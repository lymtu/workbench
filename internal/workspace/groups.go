package workspace

import (
	"errors"
	"strings"

	"github.com/google/uuid"

	"workbench/internal/store"
)

func prepareGroups(c *store.Services, prev store.Services, removed map[string]store.Environment) error {
	existing := make(map[string]bool, len(prev.Groups))
	for _, g := range prev.Groups {
		existing[g.ID] = true
	}
	services := make(map[string]bool, len(c.Services))
	for _, svc := range c.Services {
		services[svc.ID] = true
	}
	c.Groups = append([]store.Group{}, c.Groups...)
	for i := range c.Groups {
		g := &c.Groups[i]
		switch {
		case g.ID == "":
			g.ID = uuid.NewString()
		case !existing[g.ID]:
			return errors.New("服务组不存在、重复或属于另一工作区")
		default:
			delete(existing, g.ID)
		}
		if strings.TrimSpace(g.Name) == "" || strings.ContainsRune(g.Name, 0) {
			return errors.New("请输入有效的服务组名称")
		}
		seen := make(map[string]bool, len(g.ServiceIDs))
		members := make([]string, 0, len(g.ServiceIDs))
		for _, id := range g.ServiceIDs {
			if seen[id] {
				return errors.New("服务组成员重复")
			}
			seen[id] = true
			// 同次保存删除的服务可以自动解除引用，陌生 ID 必须拒绝。
			if _, ok := removed[id]; ok {
				continue
			}
			if !services[id] {
				return errors.New("服务组成员不存在或属于另一工作区")
			}
			members = append(members, id)
		}
		g.ServiceIDs = members
	}
	return nil
}
