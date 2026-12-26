package logstore

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode"
)

const (
	megabyte  = 1000000
	tailBytes = 256 << 10
)

type segment struct {
	info  os.FileInfo
	stamp int64
}

func privateFile(info os.FileInfo) bool {
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return false
	}
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && stat.Nlink == 1
}

// prune 先清过期段，再为新数据腾出空间。固定宽度的时间戳使 ReadDir 顺序等同于写入顺序。
func (l Limits) prune(dir *os.Root, reserve int, remove bool) ([]segment, error) {
	entries, err := fs.ReadDir(dir.FS(), ".")
	if err != nil {
		return nil, err
	}
	cutoff := time.Now().Add(-time.Duration(l.Days) * 24 * time.Hour)
	files := make([]segment, 0, len(entries))
	total := int64(reserve)
	for _, entry := range entries {
		name := entry.Name()
		prefix, ok := strings.CutSuffix(name, ".log")
		if !ok || len(prefix) != 19 {
			continue
		}
		value, err := strconv.ParseUint(prefix, 10, 63)
		stamp := int64(value)
		if err != nil || stamp <= 0 {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			return nil, err
		}
		if !privateFile(info) {
			return nil, fmt.Errorf("日志文件类型、链接或权限异常 %q", name)
		}
		if remove || !info.ModTime().After(cutoff) {
			if err := dir.Remove(name); err != nil {
				return nil, err
			}
			continue
		}
		files = append(files, segment{info: info, stamp: stamp})
		total += info.Size()
	}
	for total > int64(l.MaxMB)*megabyte {
		oldest := files[0].info
		if err := dir.Remove(oldest.Name()); err != nil {
			return nil, err
		}
		total -= oldest.Size()
		files = files[1:]
	}
	return files, nil
}

// 不截断已有文件。先核对打开的句柄，避免替换、硬链接或命名管道影响日志读写。
func (f segment) open(dir *os.Root, flags int) (*os.File, error) {
	file, err := dir.OpenFile(f.info.Name(), flags|syscall.O_NONBLOCK|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return nil, err
	}
	actual, err := file.Stat()
	if err == nil && (!privateFile(actual) || !os.SameFile(actual, f.info)) {
		err = errors.New("日志文件已替换")
	}
	if err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}

func (l Limits) appendOutput(dir *os.Root, data []byte) error {
	files, err := l.prune(dir, len(data), false)
	if err != nil {
		return err
	}
	file, err := l.writer(dir, files, len(data))
	if err != nil {
		return err
	}
	_, err = file.Write(data)
	return errors.Join(err, file.Close())
}

func (l Limits) writer(dir *os.Root, files []segment, size int) (*os.File, error) {
	now := time.Now()
	stamp := now.UnixNano()
	if len(files) > 0 {
		last := files[len(files)-1]
		limit := min(int64(megabyte), int64(l.MaxMB)*megabyte/4)
		sameDay := time.Unix(0, last.stamp).UTC().Truncate(24*time.Hour) == now.UTC().Truncate(24*time.Hour)
		if sameDay && last.info.Size()+int64(size) <= limit {
			return last.open(dir, os.O_APPEND|os.O_WRONLY)
		}
		stamp = max(stamp, last.stamp+1)
	}
	return dir.OpenFile(fmt.Sprintf("%019d.log", stamp), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
}

func (l Limits) tail(dir *os.Root) (string, error) {
	files, err := l.prune(dir, 0, false)
	if err != nil {
		return "", err
	}
	buf := make([]byte, tailBytes)
	start := len(buf)
	for i := len(files) - 1; i >= 0 && start > 0; i-- {
		f := files[i]
		size := f.info.Size()
		n := int(min(int64(start), size))
		file, err := f.open(dir, os.O_RDONLY)
		if err != nil {
			return "", err
		}
		_, err = file.ReadAt(buf[start-n:start], size-int64(n))
		file.Close()
		if err != nil {
			return "", err
		}
		start -= n
	}
	// 只交付文本，保留换行和制表，移除终端控制字符。
	return strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && r != '\n' && r != '\t' {
			return -1
		}
		return r
	}, string(buf[start:])), nil
}
