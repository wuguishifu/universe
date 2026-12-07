package main

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"
)

// The SHA-256 of an empty body: GET and HEAD send none.
const emptyPayloadHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

// Request headers passed on to S3, so ranged and conditional requests (how video players seek and
// revalidate) get S3's own answer.
var forwardedRequestHeaders = []string{
	"Range",
	"If-Range",
	"If-Match",
	"If-None-Match",
	"If-Modified-Since",
	"If-Unmodified-Since",
}

// S3 reads objects from an S3-compatible store with path-style addressing.
type S3 struct {
	endpoint    *url.URL
	region      string
	credentials aws.Credentials
	signer      *v4.Signer
	client      *http.Client
}

func NewS3(endpoint, region, accessKeyID, secretAccessKey string) (*S3, error) {
	u, err := url.Parse(strings.TrimRight(endpoint, "/"))
	if err != nil || u.Scheme == "" || u.Host == "" {
		return nil, fmt.Errorf("S3_ENDPOINT must be an absolute URL, got %q", endpoint)
	}
	return &S3{
		endpoint: u,
		region:   region,
		credentials: aws.Credentials{
			AccessKeyID:     accessKeyID,
			SecretAccessKey: secretAccessKey,
		},
		// The path is escaped below exactly as it's sent, so the signer mustn't escape it again.
		signer: v4.NewSigner(func(o *v4.SignerOptions) { o.DisableURIPathEscaping = true }),
		client: &http.Client{
			Transport: &http.Transport{
				Proxy: http.ProxyFromEnvironment,
				// Otherwise Go asks for gzip and unzips it, and the length and ranges passed on would no
				// longer match the body.
				DisableCompression:    true,
				ResponseHeaderTimeout: 30 * time.Second,
				IdleConnTimeout:       90 * time.Second,
				MaxIdleConnsPerHost:   16,
			},
			// Not followed: the handler answers a redirect from S3 with a 502, like any other failure.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}, nil
}

// Get sends a signed GET or HEAD for an object, with the given request headers that S3 should
// see. The caller closes the response body.
func (s *S3) Get(ctx context.Context, method string, object Object, header http.Header) (*http.Response, error) {
	path := s.endpoint.EscapedPath() + "/" + escapeSegment(object.Bucket) + "/" + escapeKey(object.Key)
	unescaped, err := url.PathUnescape(path)
	if err != nil {
		return nil, err
	}
	u := *s.endpoint
	u.Path, u.RawPath = unescaped, path

	req, err := http.NewRequestWithContext(ctx, method, u.String(), nil)
	if err != nil {
		return nil, err
	}
	for _, name := range forwardedRequestHeaders {
		if value := header.Get(name); value != "" {
			req.Header.Set(name, value)
		}
	}
	req.Header.Set("X-Amz-Content-Sha256", emptyPayloadHash)
	if err := s.signer.SignHTTP(ctx, s.credentials, req, emptyPayloadHash, "s3", s.region, time.Now()); err != nil {
		return nil, fmt.Errorf("signing: %w", err)
	}
	return s.client.Do(req)
}

// escapeKey escapes each segment of an object key, keeping the slashes between them.
func escapeKey(key string) string {
	segments := strings.Split(key, "/")
	for i, segment := range segments {
		segments[i] = escapeSegment(segment)
	}
	return strings.Join(segments, "/")
}

// escapeSegment escapes every byte but the unreserved ones, as SigV4's canonical URI does.
func escapeSegment(segment string) string {
	var b strings.Builder
	for i := 0; i < len(segment); i++ {
		c := segment[i]
		if 'A' <= c && c <= 'Z' || 'a' <= c && c <= 'z' || '0' <= c && c <= '9' || c == '-' || c == '_' || c == '.' || c == '~' {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}
