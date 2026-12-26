package service

import (
	"context"
	"slices"

	"workbench/internal/store"
)

type MemberResult struct {
	ServiceID string `json:"serviceId"`
	Error     string `json:"error"`
}

type GroupOperation struct {
	members []pendingMember
}

type pendingMember struct {
	id      string
	started <-chan error
	stopped *shutdown
}

// StartGroup 在同一临界区登记全部使用关系并占位，调用方解锁后再等启动结果。
func (m *Manager) StartGroup(ctx context.Context, id string, g store.Group) GroupOperation {
	m.mu.Lock()
	defer m.mu.Unlock()
	op := GroupOperation{members: make([]pendingMember, 0, len(g.ServiceIDs))}
	for _, sid := range g.ServiceIDs {
		key := Key{WorkspaceID: id, ID: sid}
		member := pendingMember{id: sid}
		if e := m.entries[key]; e != nil && e.state.Status == "starting" {
			// 并发组启动需要共享同一次启动的失败结果。
			waiter := make(chan error, 1)
			e.waiters = append(e.waiters, waiter)
			member.started = waiter
		} else {
			member.started = m.start(ctx, key, false)
		}
		m.entries[key].groups[g.ID] = true
		op.members = append(op.members, member)
	}
	return op
}

func (m *Manager) StopGroup(id string, g store.Group) GroupOperation {
	m.mu.Lock()
	defer m.mu.Unlock()
	op := GroupOperation{members: make([]pendingMember, 0, len(g.ServiceIDs))}
	for _, sid := range g.ServiceIDs {
		key := Key{WorkspaceID: id, ID: sid}
		member := pendingMember{id: sid}
		if e := m.entries[key]; e != nil {
			delete(e.groups, g.ID)
			if len(e.groups) == 0 {
				member.stopped = m.requestStop(key)
			}
		}
		op.members = append(op.members, member)
	}
	return op
}

func (op GroupOperation) Wait(ctx context.Context) []MemberResult {
	results := make([]MemberResult, len(op.members))
	for i, p := range op.members {
		results[i].ServiceID = p.id
		if err := p.wait(ctx); err != nil {
			results[i].Error = err.Error()
		}
	}
	return results
}

func (p pendingMember) wait(ctx context.Context) error {
	if p.started == nil {
		return p.stopped.wait(ctx)
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case err := <-p.started:
		return err
	}
}

// PruneGroups 只解除已移出的成员关系，保存配置不能替用户启动或停止服务。
func (m *Manager) PruneGroups(id string, groups []store.Group) {
	current := make(map[string][]string, len(groups))
	for _, g := range groups {
		current[g.ID] = g.ServiceIDs
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for key, e := range m.entries {
		if key.WorkspaceID != id {
			continue
		}
		for group := range e.groups {
			if !slices.Contains(current[group], key.ID) {
				delete(e.groups, group)
			}
		}
	}
}
