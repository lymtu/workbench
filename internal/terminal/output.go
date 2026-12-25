package terminal

import (
	"context"
	"fmt"
	"io"
	"sync"
)

const (
	historySize = 1 << 20
	packetSize  = 64 << 10
)

type output struct {
	mu      sync.Mutex
	ring    [historySize]byte
	end     uint64
	changed chan struct{}
	err     error
}

// The PTY reader appends at most packetSize bytes at a time.
func (o *output) append(data []byte) {
	o.mu.Lock()
	defer o.mu.Unlock()
	n := copy(o.ring[o.end%historySize:], data)
	copy(o.ring[:], data[n:])
	o.end += uint64(len(data))
	if o.changed != nil {
		close(o.changed)
		o.changed = nil
	}
}

func (o *output) finish(err error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if err == nil {
		err = io.EOF
	}
	o.err = err
	if o.changed != nil {
		close(o.changed)
	}
}

// Read waits for output at offset. A later start means older bytes were evicted.
func (s *Session) Read(ctx context.Context, offset uint64) (start uint64, data []byte, err error) {
	o := &s.output
	for {
		if err := ctx.Err(); err != nil {
			return offset, nil, err
		}
		o.mu.Lock()
		if offset > o.end {
			o.mu.Unlock()
			return offset, nil, fmt.Errorf("terminal offset %d beyond output", offset)
		}
		if offset < o.end {
			start = o.end - min(o.end-offset, historySize)
			data = make([]byte, min(o.end-start, packetSize))
			n := copy(data, o.ring[start%historySize:])
			copy(data[n:], o.ring[:])
			o.mu.Unlock()
			return start, data, nil
		}
		if o.err != nil {
			err = o.err
			o.mu.Unlock()
			return offset, nil, err
		}
		if o.changed == nil {
			o.changed = make(chan struct{})
		}
		changed := o.changed
		o.mu.Unlock()
		select {
		case <-ctx.Done():
			return offset, nil, ctx.Err()
		case <-changed:
		}
	}
}
