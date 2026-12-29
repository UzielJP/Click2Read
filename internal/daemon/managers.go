package daemon

import (
	"sync"
	"time"
)

// shareManager encapsula los túneles efímeros activos de salas compartidas con su propio mutex.
type shareManager struct {
	mu    sync.Mutex
	items map[string]*shareTunnel
}

func newShareManager() *shareManager {
	return &shareManager{items: make(map[string]*shareTunnel)}
}

func (m *shareManager) get(roomID string) (*shareTunnel, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	st, ok := m.items[roomID]
	return st, ok
}

func (m *shareManager) set(roomID string, st *shareTunnel) {
	m.mu.Lock()
	m.items[roomID] = st
	m.mu.Unlock()
}

func (m *shareManager) delete(roomID string) (*shareTunnel, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	st, ok := m.items[roomID]
	if ok {
		delete(m.items, roomID)
	}
	return st, ok
}

func (m *shareManager) drain() []*shareTunnel {
	m.mu.Lock()
	out := make([]*shareTunnel, 0, len(m.items))
	for id, st := range m.items {
		out = append(out, st)
		delete(m.items, id)
	}
	m.mu.Unlock()
	return out
}

func (m *shareManager) stopAll() {
	for _, st := range m.drain() {
		if st.cancel != nil {
			st.cancel()
		}
		if st.done != nil {
			select {
			case <-st.done:
			case <-time.After(2 * time.Second):
			}
		}
	}
}
