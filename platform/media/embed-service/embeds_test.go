package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const video = "0123456789abcdefghij"

type stubResolver struct {
	objects map[string]Object
	err     error
	calls   atomic.Int32
}

func (s *stubResolver) Resolve(_ context.Context, id string) (*Object, error) {
	s.calls.Add(1)
	if s.err != nil {
		return nil, s.err
	}
	if object, ok := s.objects[id]; ok {
		return &object, nil
	}
	return nil, nil
}

// fakeS3 serves video at /clipper/cuts/c1/0-embed.mp4, honoring ranges the way S3 does, and
// records the last request it got.
func fakeS3(t *testing.T) (*S3, *http.Request) {
	t.Helper()
	last := &http.Request{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*last = *r.Clone(context.Background())
		last.RequestURI = r.RequestURI
		if r.URL.EscapedPath() != "/clipper/cuts/c1/0-embed.mp4" {
			http.Error(w, "<Error><Code>NoSuchKey</Code></Error>", http.StatusNotFound)
			return
		}
		if !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=GKtest/") {
			http.Error(w, "unsigned", http.StatusForbidden)
			return
		}
		w.Header().Set("ETag", `"abc"`)
		w.Header().Set("Content-Type", "video/mp4")
		http.ServeContent(w, r, "0-embed.mp4", time.Unix(0, 0), strings.NewReader(video))
	}))
	t.Cleanup(server.Close)
	s3, err := NewS3(server.URL, "garage", "GKtest", "secret")
	if err != nil {
		t.Fatal(err)
	}
	return s3, last
}

func newTestServer(t *testing.T, resolver Resolver, objects ObjectGetter) *httptest.Server {
	t.Helper()
	handler := &EmbedsHandler{
		resolvers: map[string]Resolver{"clipper": resolver},
		objects:   objects,
		logger:    slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	server := httptest.NewServer(newMux("v-test", handler))
	t.Cleanup(server.Close)
	return server
}

func get(t *testing.T, method, url string, header map[string]string) (*http.Response, string) {
	t.Helper()
	req, err := http.NewRequest(method, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	for name, value := range header {
		req.Header.Set(name, value)
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res, string(body)
}

func clipperResolver() *stubResolver {
	return &stubResolver{objects: map[string]Object{"c1": {Bucket: "clipper", Key: "cuts/c1/0-embed.mp4"}}}
}

func TestServesTheWholeEmbedWithoutRedirecting(t *testing.T) {
	s3, last := fakeS3(t)
	server := newTestServer(t, clipperResolver(), s3)

	res, body := get(t, http.MethodGet, server.URL+"/embeds/clipper/c1.mp4", nil)
	if res.StatusCode != http.StatusOK || body != video {
		t.Fatalf("got %d %q", res.StatusCode, body)
	}
	for name, want := range map[string]string{
		"Content-Type":   "video/mp4",
		"Content-Length": "20",
		"Accept-Ranges":  "bytes",
		"ETag":           `"abc"`,
		"Cache-Control":  embedCacheControl,
	} {
		if got := res.Header.Get(name); got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
	if last.Header.Get("X-Amz-Content-Sha256") != emptyPayloadHash {
		t.Errorf("S3 request wasn't signed for an empty body")
	}
}

func TestPassesRangesThrough(t *testing.T) {
	s3, _ := fakeS3(t)
	server := newTestServer(t, clipperResolver(), s3)

	res, body := get(t, http.MethodGet, server.URL+"/embeds/clipper/c1.mp4", map[string]string{"Range": "bytes=5-9"})
	if res.StatusCode != http.StatusPartialContent || body != "56789" {
		t.Fatalf("got %d %q", res.StatusCode, body)
	}
	if got := res.Header.Get("Content-Range"); got != "bytes 5-9/20" {
		t.Errorf("Content-Range = %q", got)
	}

	res, _ = get(t, http.MethodGet, server.URL+"/embeds/clipper/c1.mp4", map[string]string{"Range": "bytes=50-"})
	if res.StatusCode != http.StatusRequestedRangeNotSatisfiable {
		t.Errorf("unsatisfiable range: got %d", res.StatusCode)
	}

	res, _ = get(t, http.MethodGet, server.URL+"/embeds/clipper/c1.mp4", map[string]string{"If-None-Match": `"abc"`})
	if res.StatusCode != http.StatusNotModified {
		t.Errorf("conditional request: got %d", res.StatusCode)
	}
}

func TestHeadSendsHeadersOnly(t *testing.T) {
	s3, last := fakeS3(t)
	server := newTestServer(t, clipperResolver(), s3)

	res, body := get(t, http.MethodHead, server.URL+"/embeds/clipper/c1.mp4", nil)
	if res.StatusCode != http.StatusOK || body != "" || res.Header.Get("Content-Length") != "20" {
		t.Fatalf("got %d %q, length %q", res.StatusCode, body, res.Header.Get("Content-Length"))
	}
	if last.Method != http.MethodHead {
		t.Errorf("S3 got %s, want HEAD", last.Method)
	}
}

func TestNotFound(t *testing.T) {
	s3, _ := fakeS3(t)
	resolver := clipperResolver()
	resolver.objects["gone"] = Object{Bucket: "clipper", Key: "cuts/gone/0-embed.mp4"}
	server := newTestServer(t, resolver, s3)

	for _, path := range []string{
		"/embeds/clipper/private.mp4",  // not public, or not a cut
		"/embeds/clipper/gone.mp4",     // public, but missing from S3
		"/embeds/clipper/c1.webm",      // not an mp4
		"/embeds/other/c1.mp4",         // not an app
		"/embeds/clipper/c%2E%2E1.mp4", // not an ID
		"/embeds/clipper/" + strings.Repeat("a", 129) + ".mp4",
	} {
		res, _ := get(t, http.MethodGet, server.URL+path, nil)
		if res.StatusCode != http.StatusNotFound {
			t.Errorf("%s: got %d, want 404", path, res.StatusCode)
		}
		if got := res.Header.Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s: Cache-Control = %q", path, got)
		}
	}
}

func TestFailuresAreBadGateway(t *testing.T) {
	s3, _ := fakeS3(t)
	server := newTestServer(t, &stubResolver{err: errors.New("convex down")}, s3)
	if res, _ := get(t, http.MethodGet, server.URL+"/embeds/clipper/c1.mp4", nil); res.StatusCode != http.StatusBadGateway {
		t.Errorf("resolver error: got %d", res.StatusCode)
	}

	refusing := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, r.URL.String(), http.StatusFound)
	}))
	defer refusing.Close()
	redirecting, _ := NewS3(refusing.URL, "garage", "GKtest", "secret")
	server = newTestServer(t, clipperResolver(), redirecting)
	if res, _ := get(t, http.MethodGet, server.URL+"/embeds/clipper/c1.mp4", nil); res.StatusCode != http.StatusBadGateway {
		t.Errorf("S3 redirect: got %d, want 502", res.StatusCode)
	}
}

func TestCachesFindsButNotMisses(t *testing.T) {
	stub := clipperResolver()
	cached := newCachedResolver(stub, time.Minute)
	now := time.Unix(1000, 0)
	cached.now = func() time.Time { return now }
	ctx := context.Background()

	for range 3 {
		if object, _ := cached.Resolve(ctx, "c1"); object == nil || object.Key != "cuts/c1/0-embed.mp4" {
			t.Fatalf("got %v", object)
		}
	}
	if calls := stub.calls.Load(); calls != 1 {
		t.Errorf("found item resolved %d times, want 1", calls)
	}

	now = now.Add(time.Minute)
	cached.Resolve(ctx, "c1")
	if calls := stub.calls.Load(); calls != 2 {
		t.Errorf("expired item resolved %d times in all, want 2", calls)
	}

	cached.Resolve(ctx, "private")
	cached.Resolve(ctx, "private")
	if calls := stub.calls.Load(); calls != 4 {
		t.Errorf("misses resolved %d times in all, want 4", calls)
	}
}

func TestCacheStaysBounded(t *testing.T) {
	stub := &stubResolver{objects: map[string]Object{}}
	for _, id := range []string{"a", "b", "c"} {
		stub.objects[id] = Object{Bucket: "b", Key: id}
	}
	cached := newCachedResolver(stub, time.Minute)
	cached.maxSize = 2
	for _, id := range []string{"a", "b", "c"} {
		cached.Resolve(context.Background(), id)
	}
	if len(cached.entries) > 2 {
		t.Errorf("cache grew to %d entries", len(cached.entries))
	}
}

func TestClipperResolverAsksConvex(t *testing.T) {
	var got map[string]any
	convex := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/query" {
			http.NotFound(w, r)
			return
		}
		json.NewDecoder(r.Body).Decode(&got)
		args := got["args"].(map[string]any)
		if args["cutId"] == "c1" {
			w.Write([]byte(`{"status":"success","value":{"bucket":"clipper","key":"cuts/c1/0-embed.mp4"}}`))
			return
		}
		if args["cutId"] == "boom" {
			w.Write([]byte(`{"status":"error","errorMessage":"Server Error"}`))
			return
		}
		w.Write([]byte(`{"status":"success","value":null}`))
	}))
	defer convex.Close()
	resolver := ClipperResolver{convex: NewConvex(convex.URL + "/")}
	ctx := context.Background()

	object, err := resolver.Resolve(ctx, "c1")
	if err != nil || object == nil || *object != (Object{Bucket: "clipper", Key: "cuts/c1/0-embed.mp4"}) {
		t.Fatalf("got %v, %v", object, err)
	}
	if got["path"] != "clipper/share:embedObject" || got["format"] != "json" {
		t.Errorf("asked Convex %v", got)
	}
	if object, err := resolver.Resolve(ctx, "private"); object != nil || err != nil {
		t.Errorf("private cut: got %v, %v", object, err)
	}
	if _, err := resolver.Resolve(ctx, "boom"); err == nil || !strings.Contains(err.Error(), "Server Error") {
		t.Errorf("query error: got %v", err)
	}
}

func TestEscapesKeysAsSigV4Does(t *testing.T) {
	for key, want := range map[string]string{
		"cuts/c1/0-embed.mp4": "cuts/c1/0-embed.mp4",
		"a b/c+d:e@f/g~h_i.j": "a%20b/c%2Bd%3Ae%40f/g~h_i.j",
		"ünïcode/x":           "%C3%BCn%C3%AFcode/x",
	} {
		if got := escapeKey(key); got != want {
			t.Errorf("escapeKey(%q) = %q, want %q", key, got, want)
		}
	}
}

func TestSendsTheEscapedPath(t *testing.T) {
	var path string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path = r.RequestURI
	}))
	defer server.Close()
	s3, _ := NewS3(server.URL, "garage", "GKtest", "secret")
	res, err := s3.Get(context.Background(), http.MethodGet, Object{Bucket: "clipper", Key: "a b/c:d.mp4"}, http.Header{})
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if path != "/clipper/a%20b/c%3Ad.mp4" {
		t.Errorf("sent %q", path)
	}
}

func TestHealthAndVersion(t *testing.T) {
	server := newTestServer(t, clipperResolver(), nil)
	if res, body := get(t, http.MethodGet, server.URL+"/api/health", nil); res.StatusCode != 200 || !strings.Contains(body, `"ok"`) {
		t.Errorf("health: %d %s", res.StatusCode, body)
	}
	if _, body := get(t, http.MethodGet, server.URL+"/api/version", nil); !strings.Contains(body, `"v-test"`) {
		t.Errorf("version: %s", body)
	}
}
