package security

import (
	"crypto/rand"
	"encoding/hex"
	"math/big"
)

// RandomHex returns n unpredictable bytes as hex, for names that must not be guessable.
func RandomHex(n int) (string, error) {
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// readableAlphabet leaves out 0/O, 1/I/L so a code read out on the phone or typed from a chat is not misread.
const readableAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

// ReadableCode returns n unpredictable characters from readableAlphabet, for codes people type by hand.
func ReadableCode(n int) (string, error) {
	buf := make([]byte, n)
	limit := big.NewInt(int64(len(readableAlphabet)))
	for i := range buf {
		index, err := rand.Int(rand.Reader, limit)
		if err != nil {
			return "", err
		}
		buf[i] = readableAlphabet[index.Int64()]
	}
	return string(buf), nil
}
