package workspace

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/google/uuid"

	"workbench/internal/store"
)

type credentialStore interface {
	Add(ref, value string) error
	Read(ref string) (string, error)
	Delete(ref string) error
}

func (r *Registry) Services(ctx context.Context, id string) (store.Services, error) {
	c, err := r.store.Services(ctx, id)
	if err != nil {
		return store.Services{}, err
	}
	return publicServices(c), nil
}

// 对外只返回是否已设置，绝不接受调用方提供的引用。
func publicServices(c store.Services) store.Services {
	clearRefs := func(env store.Environment) {
		for i := range env.Variables {
			env.Variables[i].SecretRef = ""
		}
	}
	clearRefs(c.Environment)
	for _, v := range c.Services {
		clearRefs(v.Environment)
	}
	return c
}

func (r *Registry) SaveServices(ctx context.Context, id string, c store.Services) (store.Services, error) {
	r.secretMu.RLock()
	defer r.secretMu.RUnlock()

	root, _, err := r.Shell(ctx, id)
	if err != nil {
		return store.Services{}, err
	}
	prev, err := r.store.Services(ctx, id)
	if err != nil {
		return store.Services{}, err
	}
	if prev.Version != c.Version {
		return store.Services{}, errors.New("服务配置已变更，请重新加载")
	}
	if err := prepareServices(root, &c, prev); err != nil {
		return store.Services{}, err
	}

	// 新增凭据使用独立随机引用。失败时仅回收本次写入，旧值仍由事务保护。
	staged := []string{}
	save := func(env store.Environment) error {
		for i := range env.Variables {
			v := &env.Variables[i]
			if !v.Sensitive || v.SecretRef != "" {
				continue
			}
			ref := uuid.NewString()
			if err := r.store.StageSecret(ctx, ref); err != nil {
				return err
			}
			if err := r.secrets.Add(ref, v.Value); err != nil {
				// Add 失败时条目并非本次创建，不能在之后的清理中删除。
				failed := fmt.Errorf("无法将 %s 写入钥匙串，请重新授权: %w", v.Name, err)
				return errors.Join(failed, r.store.FinishSecret(context.WithoutCancel(ctx), ref))
			}
			staged = append(staged, ref)
			v.SecretRef = ref
			v.Value = ""
			v.IsSet = true
		}
		return nil
	}
	err = save(c.Environment)
	for _, svc := range c.Services {
		if err != nil {
			break
		}
		err = save(svc.Environment)
	}
	if err == nil {
		err = r.store.SaveServices(ctx, store.Reference{ID: id, Path: root}, c)
	}
	if err != nil {
		return store.Services{}, errors.Join(err, r.cleanup(context.WithoutCancel(ctx), staged))
	}
	c.Version++
	return publicServices(c), nil
}

func prepareServices(root string, c *store.Services, prev store.Services) error {
	if err := prepareEnv(&c.Environment, prev.Environment); err != nil {
		return err
	}
	existing := make(map[string]store.Environment, len(prev.Services))
	for _, svc := range prev.Services {
		existing[svc.ID] = svc.Environment
	}
	c.Services = append([]store.Service{}, c.Services...)
	for i := range c.Services {
		svc := &c.Services[i]
		env, ok := existing[svc.ID]
		switch {
		case svc.ID == "":
			svc.ID = uuid.NewString()
		case !ok:
			return errors.New("服务不存在、重复或属于另一工作区")
		default:
			delete(existing, svc.ID)
		}
		if strings.TrimSpace(svc.Command) == "" || strings.ContainsRune(svc.Command, 0) {
			return errors.New("请输入有效的启动命令")
		}
		if err := validateShell(svc.Shell); err != nil {
			return err
		}
		if svc.AutoRestart {
			if svc.MaxRetries < 1 || svc.MaxRetries > 100 {
				return errors.New("重试次数应为 1 至 100")
			}
			if svc.RetrySeconds < 1 || svc.RetrySeconds > 86400 {
				return errors.New("重试间隔应为 1 至 86400 秒")
			}
		}
		dir, err := serviceDir(root, svc.Dir)
		if err != nil {
			return err
		}
		if svc.Dir != "" {
			svc.Dir = dir
			if rel, err := filepath.Rel(root, dir); err == nil && filepath.IsLocal(rel) {
				svc.Dir = rel
			}
		}
		if err := prepareEnv(&svc.Environment, env); err != nil {
			return err
		}
	}
	return prepareGroups(c, prev, existing)
}

func prepareEnv(env *store.Environment, prev store.Environment) error {
	env.Files = append([]string{}, env.Files...)
	for _, file := range env.Files {
		if strings.TrimSpace(file) == "" || strings.ContainsRune(file, 0) {
			return errors.New("请输入有效的环境变量文件路径")
		}
	}
	refs := map[string]string{}
	for _, v := range prev.Variables {
		refs[v.Name] = v.SecretRef
	}
	seen := map[string]bool{}
	validName := regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
	env.Variables = append([]store.Variable{}, env.Variables...)
	for i := range env.Variables {
		v := &env.Variables[i]
		if !validName.MatchString(v.Name) || seen[v.Name] {
			return errors.New("环境变量名称无效或重复")
		}
		seen[v.Name] = true
		if strings.ContainsRune(v.Value, 0) {
			return fmt.Errorf("%s 的值含空字符", v.Name)
		}
		v.SecretRef = ""
		if !v.Sensitive {
			v.IsSet = false
			continue
		}
		if v.Value != "" {
			continue
		}
		if !v.IsSet || refs[v.Name] == "" {
			return fmt.Errorf("请重新填写敏感变量 %s", v.Name)
		}
		v.SecretRef = refs[v.Name]
	}
	return nil
}

func (r *Registry) CleanupSecrets(ctx context.Context) error {
	r.secretMu.Lock()
	defer r.secretMu.Unlock()
	refs, err := r.store.PendingSecrets(ctx)
	if err != nil {
		return err
	}
	return r.cleanup(ctx, refs)
}

func (r *Registry) cleanup(ctx context.Context, refs []string) error {
	var failed error
	for _, ref := range refs {
		if err := ctx.Err(); err != nil {
			return errors.Join(failed, err)
		}
		if err := r.secrets.Delete(ref); err != nil {
			failed = fmt.Errorf("钥匙串条目待清理，请重新授权后重试: %w", err)
			continue
		}
		if err := r.store.FinishSecret(ctx, ref); err != nil {
			failed = err
		}
	}
	return failed
}
