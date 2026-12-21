package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const (
	maxUploadSize = 5 << 20
	// maxVideoSize fits a 15-second banner film without making the shop slow on mobile data.
	maxVideoSize = 20 << 20
)

var allowedImageTypes = map[string]string{
	"image/jpeg": ".jpg",
	"image/png":  ".png",
	"image/webp": ".webp",
}

var allowedImageExtensions = map[string]bool{
	".jpg":  true,
	".jpeg": true,
	".png":  true,
	".webp": true,
}

var allowedVideoTypes = map[string]string{
	"video/mp4":  ".mp4",
	"video/webm": ".webm",
}

// UploadHandler stores the owner's shop pictures and banner films under the public uploads folder.
type UploadHandler struct {
	RootDir string
}

// ProductImage stores one product photo.
func (h UploadHandler) ProductImage(c *gin.Context) {
	h.uploadImage(c, "products")
}

// TryOnMockup stores one try-on picture.
func (h UploadHandler) TryOnMockup(c *gin.Context) {
	h.uploadImage(c, "try-on")
}

// BannerImage stores one banner photo.
func (h UploadHandler) BannerImage(c *gin.Context) {
	h.uploadImage(c, "banners")
}

// BannerVideo stores one banner film. Its type is read from the content, never from the name.
func (h UploadHandler) BannerVideo(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxVideoSize+1<<10)
	file, err := c.FormFile("video")
	if err != nil || file.Size > maxVideoSize {
		c.JSON(http.StatusBadRequest, gin.H{"error": "choose an MP4 or WebM video of 20MB or smaller"})
		return
	}
	opened, err := file.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "could not read the video"})
		return
	}
	defer opened.Close()
	header := make([]byte, 512)
	n, _ := opened.Read(header)
	extension, ok := allowedVideoTypes[http.DetectContentType(header[:n])]
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "only mp4 and webm videos are allowed"})
		return
	}
	h.store(c, opened, "banners", uniqueFilename(file.Filename, extension))
}

// uploadImage checks one posted picture and stores it in a folder under uploads.
func (h UploadHandler) uploadImage(c *gin.Context, folder string) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxUploadSize)

	file, err := c.FormFile("image")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "image file is required"})
		return
	}
	if file.Size > maxUploadSize {
		c.JSON(http.StatusBadRequest, gin.H{"error": "image must be 5MB or smaller"})
		return
	}
	originalExtension := strings.ToLower(filepath.Ext(file.Filename))
	if !allowedImageExtensions[originalExtension] {
		c.JSON(http.StatusBadRequest, gin.H{"error": "only jpg, jpeg, png, and webp images are allowed"})
		return
	}

	opened, err := file.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "could not read image"})
		return
	}
	defer opened.Close()

	header := make([]byte, 512)
	n, _ := opened.Read(header)
	contentType := http.DetectContentType(header[:n])
	extension, ok := allowedImageTypes[contentType]
	if !ok && isWebP(header[:n]) {
		extension = ".webp"
		ok = true
	}
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "only jpg, jpeg, png, and webp images are allowed"})
		return
	}
	h.store(c, opened, folder, uniqueFilename(file.Filename, extension))
}

// store writes a checked upload from its start and answers with its public path.
func (h UploadHandler) store(c *gin.Context, opened multipart.File, folder, filename string) {
	if _, err := opened.Seek(0, 0); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "could not read the file"})
		return
	}
	targetDir := filepath.Join(h.RootDir, "backend", "uploads", folder)
	if err := os.MkdirAll(targetDir, 0755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not prepare upload folder"})
		return
	}

	targetPath := filepath.Join(targetDir, filename)
	out, err := os.Create(targetPath)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the file"})
		return
	}
	defer out.Close()

	if _, err := out.ReadFrom(opened); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the file"})
		return
	}

	// A host-free path keeps stored product images valid after the API moves to another domain.
	c.JSON(http.StatusOK, gin.H{"url": "/uploads/" + folder + "/" + filename})
}

func uniqueFilename(originalName string, extension string) string {
	base := strings.TrimSuffix(filepath.Base(originalName), filepath.Ext(originalName))
	base = safeFilename(base)
	if base == "" {
		base = "image"
	}

	randomBytes := make([]byte, 8)
	if _, err := rand.Read(randomBytes); err != nil {
		return fmt.Sprintf("%s-%d%s", base, time.Now().UnixNano(), extension)
	}

	return fmt.Sprintf("%s-%s%s", base, hex.EncodeToString(randomBytes), extension)
}

func safeFilename(value string) string {
	value = strings.ToLower(value)
	var builder strings.Builder
	previousDash := false
	for _, char := range value {
		isSafe := char >= 'a' && char <= 'z' || char >= '0' && char <= '9'
		if isSafe {
			builder.WriteRune(char)
			previousDash = false
			continue
		}
		if !previousDash {
			builder.WriteRune('-')
			previousDash = true
		}
	}
	return strings.Trim(builder.String(), "-")
}

func isWebP(header []byte) bool {
	return len(header) >= 12 && string(header[0:4]) == "RIFF" && string(header[8:12]) == "WEBP"
}
