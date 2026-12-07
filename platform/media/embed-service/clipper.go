package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// ClipperService asks clipper-service where public cuts' files are.
type ClipperService struct {
	baseURL string
	token   string
	client  *http.Client
}

func NewClipperService(baseURL, token string) *ClipperService {
	return &ClipperService{
		baseURL: strings.TrimRight(baseURL, "/"),
		token:   token,
		client:  &http.Client{Timeout: 10 * time.Second},
	}
}

// EmbedObject is where a public cut's embed (or the cut itself, without one) is stored, from
// `GET /api/cuts/:cutId/embed-object`. Nil, with no error, for a cut that's private or doesn't
// exist.
func (c *ClipperService) EmbedObject(ctx context.Context, cutID string) (*Object, error) {
	endpoint := c.baseURL + "/api/cuts/" + url.PathEscape(cutID) + "/embed-object"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	res, err := c.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("clipper-service: %w", err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("clipper-service: %w", err)
	}
	switch res.StatusCode {
	case http.StatusOK:
		var object Object
		if err := json.Unmarshal(raw, &object); err != nil {
			return nil, fmt.Errorf("clipper-service: %w", err)
		}
		return &object, nil
	case http.StatusNotFound:
		return nil, nil
	default:
		return nil, fmt.Errorf("clipper-service: HTTP %d: %s", res.StatusCode, truncate(raw, 200))
	}
}

func truncate(b []byte, n int) string {
	if len(b) > n {
		return string(b[:n]) + "…"
	}
	return string(b)
}
