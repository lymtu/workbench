package desktop

import (
	"context"

	"workbench/internal/store"
)

func (s *WorkspaceService) LogLimits(ctx context.Context) (store.LogLimits, error) {
	return s.logs.Limits(ctx)
}

func (s *WorkspaceService) ServiceLog(ctx context.Context, id, serviceID string) (string, error) {
	return s.logs.Tail(ctx, id, serviceID)
}

func (s *WorkspaceService) LogWarning() string { return s.logs.Warning() }

func (s *WorkspaceService) RetryLogCleanup(ctx context.Context) string {
	return s.logs.Cleanup(ctx, true)
}
