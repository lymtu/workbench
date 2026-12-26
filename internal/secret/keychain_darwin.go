// Package secret limits credential access to Workbench's own Keychain service.
package secret

import (
	"errors"

	"github.com/google/uuid"
	keychain "github.com/keybase/go-keychain"
)

const service = "Workbench.ServiceEnvironment"

type Keychain struct{}

// Never pass a blank or malformed account to SecItemDelete. A missing filter
// could delete every credential in this service.
func validate(ref string) error {
	id, err := uuid.Parse(ref)
	if err != nil || id.String() != ref {
		return errors.New("钥匙串引用无效")
	}
	return nil
}

func (Keychain) Add(ref, value string) error {
	if err := validate(ref); err != nil {
		return err
	}
	item := keychain.NewGenericPassword(
		service,
		ref,
		"Workbench",
		[]byte(value),
		"",
	)
	item.SetSynchronizable(keychain.SynchronizableNo)
	item.SetAccessible(keychain.AccessibleWhenUnlockedThisDeviceOnly)
	return keychain.AddItem(item)
}

func (Keychain) Read(ref string) (string, error) {
	if err := validate(ref); err != nil {
		return "", err
	}
	data, err := keychain.GetGenericPassword(
		service,
		ref,
		"Workbench",
		"",
	)
	if err != nil {
		return "", err
	}
	if len(data) == 0 {
		return "", errors.New("钥匙串条目缺失")
	}
	return string(data), nil
}

func (Keychain) Delete(ref string) error {
	if err := validate(ref); err != nil {
		return err
	}
	err := keychain.DeleteGenericPasswordItem(service, ref)
	if errors.Is(err, keychain.ErrorItemNotFound) {
		return nil
	}
	return err
}
