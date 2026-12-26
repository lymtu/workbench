package store

import (
	"context"
	"database/sql"
)

type Group struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	ServiceIDs []string `json:"serviceIds"`
}

func migrateGroups(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `
CREATE TABLE service_groups(
 workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 id TEXT PRIMARY KEY NOT NULL CHECK(id!=''),
 name TEXT NOT NULL,
 position INTEGER NOT NULL,
 UNIQUE(workspace,id), UNIQUE(workspace,position)
);
CREATE TABLE group_members(
 workspace TEXT NOT NULL,
 group_id TEXT NOT NULL,
 service TEXT NOT NULL,
 position INTEGER NOT NULL,
 PRIMARY KEY(group_id,service), UNIQUE(group_id,position),
 FOREIGN KEY(workspace,group_id) REFERENCES service_groups(workspace,id) ON DELETE CASCADE,
 FOREIGN KEY(workspace,service) REFERENCES services(workspace,id) ON DELETE CASCADE
);
PRAGMA user_version=4;`)
	return err
}

func (c *Services) readGroups(ctx context.Context, tx *sql.Tx, id string) error {
	rows, err := tx.QueryContext(ctx, `SELECT g.id,g.name,m.service FROM service_groups g
 LEFT JOIN group_members m ON g.id=m.group_id
 WHERE g.workspace=? ORDER BY g.position,m.position`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var group Group
		var member sql.NullString
		if err := rows.Scan(&group.ID, &group.Name, &member); err != nil {
			return err
		}
		n := len(c.Groups)
		if n == 0 || c.Groups[n-1].ID != group.ID {
			group.ServiceIDs = []string{}
			c.Groups = append(c.Groups, group)
		}
		if member.Valid {
			g := &c.Groups[len(c.Groups)-1]
			g.ServiceIDs = append(g.ServiceIDs, member.String)
		}
	}
	return rows.Err()
}

func (c Services) writeGroups(ctx context.Context, tx *sql.Tx, id string) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM service_groups WHERE workspace=?", id); err != nil {
		return err
	}
	for i, g := range c.Groups {
		_, err := tx.ExecContext(
			ctx,
			"INSERT INTO service_groups(workspace,id,name,position) VALUES(?,?,?,?)",
			id,
			g.ID,
			g.Name,
			i,
		)
		if err != nil {
			return err
		}
		for j, sid := range g.ServiceIDs {
			_, err := tx.ExecContext(
				ctx,
				"INSERT INTO group_members(workspace,group_id,service,position) VALUES(?,?,?,?)",
				id,
				g.ID,
				sid,
				j,
			)
			if err != nil {
				return err
			}
		}
	}
	return nil
}
