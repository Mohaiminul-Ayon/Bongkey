package handlers

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"bongkey/backend/internal/banners"
	"bongkey/backend/internal/middleware"

	"github.com/gin-gonic/gin"
)

// BannerHandler serves the shop's banners and lets the owner edit them and the notice line.
type BannerHandler struct{ Service banners.Service }

// Showing returns the notice and the banners customers see today; public.
func (h BannerHandler) Showing(c *gin.Context) {
	shop, err := h.Service.Showing(c.Request.Context(), time.Now())
	respondBanners(c, shop, err)
}

// AdminList returns every banner, hidden and future ones included.
func (h BannerHandler) AdminList(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	shop, err := h.Service.All(c.Request.Context())
	respondBanners(c, shop, err)
}

// respondBanners writes the banner list or a generic error.
func respondBanners(c *gin.Context, shop banners.Shop, err error) {
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load banners"})
		return
	}
	c.JSON(http.StatusOK, shop)
}

// readBanner reads a bounded banner body, answering 400 itself on failure. The id comes only from the URL.
func readBanner(c *gin.Context, id int) (banners.Banner, bool) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var b banners.Banner
	if err := c.ShouldBindJSON(&b); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid banner data"})
		return b, false
	}
	b.ID = id
	return b, true
}

// Create saves a new banner and names it for the action log.
func (h BannerHandler) Create(c *gin.Context) {
	b, ok := readBanner(c, 0)
	if !ok {
		return
	}
	saved, err := h.Service.Create(c.Request.Context(), b)
	if err != nil {
		bannerProblem(c, err)
		return
	}
	c.Set(middleware.ActionRecordKey, strconv.Itoa(saved.ID))
	c.JSON(http.StatusCreated, saved)
}

// Update saves changes to one banner.
func (h BannerHandler) Update(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		bannerProblem(c, banners.ErrNotFound)
		return
	}
	b, ok := readBanner(c, id)
	if !ok {
		return
	}
	saved, err := h.Service.Update(c.Request.Context(), b)
	if err != nil {
		bannerProblem(c, err)
		return
	}
	c.JSON(http.StatusOK, saved)
}

// Delete removes one banner. Its files stay on disk, because another banner may use them.
func (h BannerHandler) Delete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		bannerProblem(c, banners.ErrNotFound)
		return
	}
	respondBannerSaved(c, h.Service.Delete(c.Request.Context(), id))
}

// Reorder saves the order of the banners from {"ids": [3, 1, 2]}.
func (h BannerHandler) Reorder(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10)
	var req struct {
		IDs []int `json:"ids"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid banner order"})
		return
	}
	respondBannerSaved(c, h.Service.Reorder(c.Request.Context(), req.IDs))
}

// SetNotice saves the line above the shop's menu; an empty text hides it.
func (h BannerHandler) SetNotice(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<10)
	var req struct {
		Notice string `json:"notice"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid notice"})
		return
	}
	respondBannerSaved(c, h.Service.SetNotice(c.Request.Context(), req.Notice))
}

// respondBannerSaved answers 204, or the problem.
func respondBannerSaved(c *gin.Context, err error) {
	if err != nil {
		bannerProblem(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// bannerProblem maps a banner error to a safe answer.
func bannerProblem(c *gin.Context, err error) {
	switch {
	case errors.Is(err, banners.ErrInvalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": "check the banner: it needs a photo, short words, a page for its button, and a last day on or after the first"})
	case errors.Is(err, banners.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "banner not found"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the banner"})
	}
}
