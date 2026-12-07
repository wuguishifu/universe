package main

import (
	"context"
	"sync"
	"time"
)

// Object is where an embed is stored.
type Object struct {
	Bucket string `json:"bucket"`
	Key    string `json:"key"`
}

// A Resolver finds the object behind one app's item, and decides whether it's public. A nil
// object (with no error) is a 404: an item that doesn't exist and one that isn't public look the
// same.
type Resolver interface {
	Resolve(ctx context.Context, id string) (*Object, error)
}

// ClipperResolver finds a public cut's embed (`/embeds/clipper/<cutId>.mp4`).
type ClipperResolver struct {
	convex *Convex
}

func (r ClipperResolver) Resolve(ctx context.Context, cutID string) (*Object, error) {
	var object *Object
	if err := r.convex.Query(ctx, "clipper/share:embedObject", map[string]string{"cutId": cutID}, &object); err != nil {
		return nil, err
	}
	return object, nil
}

// cachedResolver remembers what it found for ttl. A video player makes several range requests
// for one play, and they shouldn't each ask the app again. Only finds are remembered: an item that
// was just made public works at once, and one made private stops within ttl.
type cachedResolver struct {
	next    Resolver
	ttl     time.Duration
	maxSize int
	now     func() time.Time

	mu      sync.Mutex
	entries map[string]cacheEntry
}

type cacheEntry struct {
	object  Object
	expires time.Time
}

func newCachedResolver(next Resolver, ttl time.Duration) *cachedResolver {
	return &cachedResolver{
		next:    next,
		ttl:     ttl,
		maxSize: 10_000,
		now:     time.Now,
		entries: map[string]cacheEntry{},
	}
}

func (c *cachedResolver) Resolve(ctx context.Context, id string) (*Object, error) {
	now := c.now()
	c.mu.Lock()
	entry, ok := c.entries[id]
	c.mu.Unlock()
	if ok && now.Before(entry.expires) {
		object := entry.object
		return &object, nil
	}

	object, err := c.next.Resolve(ctx, id)
	if err != nil || object == nil {
		return object, err
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= c.maxSize {
		for key, e := range c.entries {
			if !now.Before(e.expires) {
				delete(c.entries, key)
			}
		}
		// Still full of live entries: start over rather than grow without bound.
		if len(c.entries) >= c.maxSize {
			c.entries = map[string]cacheEntry{}
		}
	}
	c.entries[id] = cacheEntry{object: *object, expires: now.Add(c.ttl)}
	return object, nil
}
