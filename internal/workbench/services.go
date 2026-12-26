package workbench

import (
	"context"
	"errors"
	"slices"

	"workbench/internal/service"
	"workbench/internal/store"
)

func (s *Sessions) ServiceStates(id string) service.Snapshot {
	return s.services.Snapshot(id)
}

func (s *Sessions) StartService(ctx context.Context, key service.Key, restart bool) error {
	result, err := s.start(ctx, key, restart)
	if err != nil {
		return err
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case err := <-result:
		return err
	}
}

func (s *Sessions) start(ctx context.Context, key service.Key, restart bool) (<-chan error, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.isQuitting {
		return nil, errors.New("正在退出工作台")
	}
	if s.saving[key.WorkspaceID] {
		return nil, errors.New("请等待服务配置保存完成")
	}
	cfg, err := s.registry.Services(ctx, key.WorkspaceID)
	if err != nil {
		return nil, err
	}
	if !slices.ContainsFunc(cfg.Services, func(v store.Service) bool { return v.ID == key.ID }) {
		return nil, errors.New("服务不存在")
	}
	return s.services.Start(ctx, key, restart), nil
}

func (s *Sessions) StopService(ctx context.Context, key service.Key) error {
	return s.services.Stop(ctx, key)
}

func (s *Sessions) SaveServices(ctx context.Context, id string, c store.Services) (store.Services, error) {
	keep := make(map[string]bool, len(c.Services))
	for _, v := range c.Services {
		keep[v.ID] = true
	}
	if err := s.beginSave(id, keep); err != nil {
		return store.Services{}, err
	}
	defer func() {
		s.mu.Lock()
		delete(s.saving, id)
		s.mu.Unlock()
	}()
	saved, err := s.registry.SaveServices(ctx, id, c)
	if err != nil {
		return store.Services{}, err
	}
	s.services.Forget(id, keep)
	s.services.PruneGroups(id, saved.Groups)
	return saved, nil
}

func (s *Sessions) beginSave(id string, keep map[string]bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.isQuitting || s.saving[id] {
		return errors.New("正在退出或保存服务配置")
	}
	if err := s.services.CheckRemoval(id, keep); err != nil {
		return err
	}
	s.saving[id] = true
	return nil
}

func (s *Sessions) StartGroup(ctx context.Context, id, groupID string) ([]service.MemberResult, error) {
	op, err := s.group(ctx, service.Key{WorkspaceID: id, ID: groupID}, true)
	if err != nil {
		return nil, err
	}
	return op.Wait(ctx), nil
}

func (s *Sessions) StopGroup(ctx context.Context, id, groupID string) ([]service.MemberResult, error) {
	op, err := s.group(ctx, service.Key{WorkspaceID: id, ID: groupID}, false)
	if err != nil {
		return nil, err
	}
	return op.Wait(ctx), nil
}

func (s *Sessions) group(ctx context.Context, key service.Key, start bool) (service.GroupOperation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.isQuitting || s.saving[key.WorkspaceID] {
		return service.GroupOperation{}, errors.New("正在退出或保存服务配置")
	}
	cfg, err := s.registry.Services(ctx, key.WorkspaceID)
	if err != nil {
		return service.GroupOperation{}, err
	}
	for _, g := range cfg.Groups {
		if g.ID != key.ID {
			continue
		}
		if start {
			return s.services.StartGroup(ctx, key.WorkspaceID, g), nil
		}
		return s.services.StopGroup(key.WorkspaceID, g), nil
	}
	return service.GroupOperation{}, errors.New("服务组不存在")
}
