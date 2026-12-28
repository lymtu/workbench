package desktop

import (
	"context"
	"errors"

	"workbench/internal/service"
	"workbench/internal/store"
	"workbench/internal/workbench"
)

func (s *WorkspaceService) ChooseServiceDirectory() (string, error) {
	return s.chooseDirectory()
}

func (s *WorkspaceService) AppShell(ctx context.Context) (Config, error) {
	cfg, err := s.registry.AppShell(ctx)
	return Config(cfg), err
}

func (s *WorkspaceService) SaveAppSettings(
	ctx context.Context,
	update store.AppSettings,
) (store.AppSettings, error) {
	return workbench.SaveAppSettings(
		ctx,
		s.registry,
		s.logs,
		update,
	)
}

func (s *WorkspaceService) Services(ctx context.Context, id string) (store.Services, error) {
	return s.registry.Services(ctx, id)
}

func (s *WorkspaceService) SaveServices(ctx context.Context, id string, c store.Services) (store.Services, error) {
	saved, err := s.sessions.SaveServices(ctx, id, c)
	if err != nil {
		return store.Services{}, err
	}
	s.notifyPanel()
	s.cleanup(ctx)
	return saved, nil
}

// 已提交的删除或保存不能因钥匙串清理失败而重放。
func (s *WorkspaceService) cleanup(ctx context.Context) {
	if s.logs != nil {
		s.logs.Cleanup(context.WithoutCancel(ctx), false)
	}
	if err := s.registry.CleanupSecrets(ctx); err != nil && s.warning != nil {
		s.warning(err)
	}
}

func (s *WorkspaceService) ServiceStates(id string) service.Snapshot {
	return s.sessions.ServiceStates(id)
}

func (s *WorkspaceService) StartService(ctx context.Context, id, serviceID string) error {
	return s.start(ctx, service.Key{WorkspaceID: id, ID: serviceID}, false)
}

func (s *WorkspaceService) RestartService(ctx context.Context, id, serviceID string) error {
	return s.start(ctx, service.Key{WorkspaceID: id, ID: serviceID}, true)
}

func (s *WorkspaceService) start(ctx context.Context, key service.Key, restart bool) error {
	if !s.guard.ready() {
		return errors.New("工作台尚未就绪或正在退出")
	}
	return s.sessions.StartService(ctx, key, restart)
}

func (s *WorkspaceService) StopService(ctx context.Context, id, serviceID string) error {
	return s.sessions.StopService(ctx, service.Key{WorkspaceID: id, ID: serviceID})
}

func (s *WorkspaceService) StartGroup(ctx context.Context, id, groupID string) ([]service.MemberResult, error) {
	if !s.guard.ready() {
		return nil, errors.New("工作台尚未就绪或正在退出")
	}
	return s.sessions.StartGroup(ctx, id, groupID)
}

func (s *WorkspaceService) StopGroup(ctx context.Context, id, groupID string) ([]service.MemberResult, error) {
	return s.sessions.StopGroup(ctx, id, groupID)
}
