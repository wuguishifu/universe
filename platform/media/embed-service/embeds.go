package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// What the embeds route reads objects with; *S3 in production.
type ObjectGetter interface {
	Get(ctx context.Context, method string, object Object, header http.Header) (*http.Response, error)
}

// IDs are an app's own (Convex IDs for clipper); this only keeps junk away from the resolvers.
var itemIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// S3 statuses passed on as they are: a whole object, a range, or the answer to a conditional or
// unsatisfiable request. Anything else is an error of ours, not the client's.
var passedStatuses = map[int]bool{
	http.StatusOK:                           true,
	http.StatusPartialContent:               true,
	http.StatusNotModified:                  true,
	http.StatusPreconditionFailed:           true,
	http.StatusRequestedRangeNotSatisfiable: true,
}

// Response headers passed on from S3.
var forwardedResponseHeaders = []string{
	"Content-Type",
	"Content-Length",
	"Content-Range",
	"Accept-Ranges",
	"ETag",
	"Last-Modified",
}

// How long clients may keep a response. Matches the resolvers' cache, so a cut made private
// stops playing within about this long.
const embedCacheControl = "public, max-age=60"

// EmbedsHandler serves `/embeds/<app>/<id>.mp4`: the object an app's resolver finds, streamed
// straight from S3 rather than redirected to, since Discord's video proxy can't follow a
// redirect to it.
type EmbedsHandler struct {
	resolvers map[string]Resolver
	objects   ObjectGetter
	logger    *slog.Logger
}

func (h *EmbedsHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	start := time.Now()
	app := r.PathValue("app")
	id, ok := strings.CutSuffix(r.PathValue("file"), ".mp4")
	resolver := h.resolvers[app]
	if !ok || resolver == nil || !itemIDPattern.MatchString(id) {
		notFound(w)
		return
	}
	logger := h.logger.With("app", app, "id", id, "method", r.Method)

	object, err := resolver.Resolve(r.Context(), id)
	if err != nil {
		logger.Error("resolving embed", "error", err)
		http.Error(w, "Bad gateway", http.StatusBadGateway)
		return
	}
	if object == nil {
		notFound(w)
		return
	}

	res, err := h.objects.Get(r.Context(), r.Method, *object, r.Header)
	if err != nil {
		if !errors.Is(r.Context().Err(), context.Canceled) {
			logger.Error("reading embed", "bucket", object.Bucket, "key", object.Key, "error", err)
		}
		http.Error(w, "Bad gateway", http.StatusBadGateway)
		return
	}
	defer res.Body.Close()

	if res.StatusCode == http.StatusNotFound {
		logger.Warn("embed missing from S3", "bucket", object.Bucket, "key", object.Key)
		notFound(w)
		return
	}
	if !passedStatuses[res.StatusCode] {
		body, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		logger.Error("S3 refused embed", "bucket", object.Bucket, "key", object.Key,
			"status", res.StatusCode, "body", string(body))
		http.Error(w, "Bad gateway", http.StatusBadGateway)
		return
	}

	for _, name := range forwardedResponseHeaders {
		if value := res.Header.Get(name); value != "" {
			w.Header().Set(name, value)
		}
	}
	if w.Header().Get("Content-Type") == "" {
		w.Header().Set("Content-Type", "video/mp4")
	}
	w.Header().Set("Cache-Control", embedCacheControl)
	w.WriteHeader(res.StatusCode)

	var written int64
	if r.Method != http.MethodHead {
		written, err = io.Copy(w, res.Body)
	}
	attrs := []any{"status", res.StatusCode, "bytes", written, "ms", time.Since(start).Milliseconds()}
	if err != nil && r.Context().Err() == nil {
		logger.Warn("embed stream cut short", append(attrs, "error", err)...)
		return
	}
	logger.Info("served embed", attrs...)
}

func notFound(w http.ResponseWriter) {
	// Never cached: an item made public should play at once.
	w.Header().Set("Cache-Control", "no-store")
	http.Error(w, "Not found", http.StatusNotFound)
}
