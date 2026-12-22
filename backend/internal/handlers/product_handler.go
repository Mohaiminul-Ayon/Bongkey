package handlers

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"bongkey/backend/internal/autofill"
	"bongkey/backend/internal/catalog"
	"bongkey/backend/internal/middleware"
	"bongkey/backend/internal/models"
	"bongkey/backend/internal/security"

	"github.com/gin-gonic/gin"
)

type productRequest struct {
	CategoryID            int      `json:"category_id"`
	Name                  string   `json:"name"`
	SKU                   string   `json:"sku"`
	Slug                  string   `json:"slug"`
	Description           string   `json:"description"`
	Price                 int      `json:"price"`
	OldPrice              int      `json:"old_price"`
	BrandTier             string   `json:"brand_tier"`
	FrameType             string   `json:"frame_type"`
	Gender                string   `json:"gender"`
	Material              string   `json:"material"`
	Color                 string   `json:"color"`
	Size                  string   `json:"size"`
	LensWidth             string   `json:"lens_width"`
	BridgeWidth           string   `json:"bridge_width"`
	TempleLength          string   `json:"temple_length"`
	StockQuantity         int      `json:"stock_quantity"`
	ExpectedStockQuantity *int     `json:"expected_stock_quantity"`
	LowStockThreshold     int      `json:"low_stock_threshold"`
	ImageURL              string   `json:"image_url"`
	TryOnImageURL         string   `json:"try_on_image_url"`
	GalleryURLs           []string `json:"gallery_urls"`
	Shapes                []string `json:"shapes"`
	IsFeatured            bool     `json:"is_featured"`
	IsActive              bool     `json:"is_active"`
	// SuggestionID is the autofill answer this new product started from; 0 means it was filled by hand.
	SuggestionID int64 `json:"suggestion_id"`
}

// catalogCache lets the shopper's own browser reuse public catalog answers for a minute. Set it on successful answers
// only, so an error is never remembered; checkout reads past it and the server prices every order itself.
const catalogCache = "private, max-age=60"

// ProductHandler maps product HTTP requests to catalog decisions.
type ProductHandler struct {
	Service catalog.ProductService
	// Lessons remembers what staff changed in an autofill answer; nil remembers nothing.
	Lessons LessonKeeper
}

// LessonKeeper learns from a saved product.
type LessonKeeper interface {
	Learn(ctx context.Context, suggestionID int64, productID int, final autofill.Fields) error
}

type variantRequest struct {
	SKU           string `json:"sku"`
	Color         string `json:"color"`
	Size          string `json:"size"`
	Price         int    `json:"price"`
	StockQuantity int    `json:"stock_quantity"`
}

// ListVariants returns owner-visible sizes and colors for one product group.
func (h ProductHandler) ListVariants(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	variants, err := h.Service.ListVariants(c.Request.Context(), id, true)
	if err != nil {
		productError(c, err, "could not load variants")
		return
	}
	c.JSON(http.StatusOK, variants)
}

// CreateVariant accepts one independent SKU under an existing root product.
func (h ProductHandler) CreateVariant(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req variantRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid variant data"})
		return
	}
	variant, err := h.Service.CreateVariant(c.Request.Context(), id, catalog.VariantInput{SKU: req.SKU, Color: req.Color, Size: req.Size, Price: req.Price, StockQuantity: req.StockQuantity})
	if err != nil {
		productError(c, err, "could not create variant")
		return
	}
	c.JSON(http.StatusCreated, variant)
}

// ListProducts returns published products, optionally filtered by price and sorted.
func (h ProductHandler) ListProducts(c *gin.Context) {
	minPrice, ok := queryInt(c, "min_price")
	if !ok {
		return
	}
	maxPrice, ok := queryInt(c, "max_price")
	if !ok {
		return
	}
	h.listProducts(c, false, false, catalog.ListFilter{MinPrice: minPrice, MaxPrice: maxPrice, Sort: c.Query("sort")})
}

// SearchFrames answers the shop assistant's frame search: up to 10 in-stock frames with only the options that fit.
// It is public and read-only like the catalog, and never returns stock counts.
func (h ProductHandler) SearchFrames(c *gin.Context) {
	minPrice, ok := queryInt(c, "min_price")
	if !ok {
		return
	}
	maxPrice, ok := queryInt(c, "max_price")
	if !ok {
		return
	}
	result, err := h.Service.SearchFrames(c.Request.Context(), catalog.FrameSearch{
		Type: c.Query("type"), Gender: c.Query("gender"), Shape: c.Query("shape"), Colour: c.Query("colour"),
		MinPrice: minPrice, MaxPrice: maxPrice,
	})
	if errors.Is(err, catalog.ErrInvalidFilter) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "type, gender, shape, colour or price is not valid"})
		return
	}
	if err != nil {
		productError(c, err, "could not search frames")
		return
	}
	c.JSON(http.StatusOK, result)
}

// ListFeaturedProducts returns published featured products.
func (h ProductHandler) ListFeaturedProducts(c *gin.Context) {
	h.listProducts(c, true, false, catalog.ListFilter{})
}

// AdminListProducts returns the owner catalog, including unpublished products.
func (h ProductHandler) AdminListProducts(c *gin.Context) {
	h.listProducts(c, false, true, catalog.ListFilter{})
}

// queryInt reads an optional whole-number query value; a missing value is 0, and text like "abc" gets a 400.
func queryInt(c *gin.Context, name string) (int, bool) {
	raw := c.Query(name)
	if raw == "" {
		return 0, true
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": name + " must be a whole number"})
		return 0, false
	}
	return value, true
}

// listProducts delegates filtering and maps storage failures to safe responses.
func (h ProductHandler) listProducts(c *gin.Context, featuredOnly, includeInactive bool, filter catalog.ListFilter) {
	products, err := h.Service.List(c.Request.Context(), featuredOnly, includeInactive, filter)
	if err != nil {
		productError(c, err, "could not load products")
		return
	}
	// The staff list has unpublished frames and must show an edit at once, so it keeps AdminAuth's no-store.
	if !includeInactive {
		c.Header("Cache-Control", catalogCache)
	}
	c.JSON(http.StatusOK, products)
}

// GetProduct returns one published product by its slug.
func (h ProductHandler) GetProduct(c *gin.Context) {
	product, err := h.Service.GetBySlug(c.Request.Context(), c.Param("slug"))
	if err != nil {
		productError(c, err, "could not load product")
		return
	}
	c.Header("Cache-Control", catalogCache)
	c.JSON(http.StatusOK, product)
}

// CreateProduct accepts a new product from staff and delegates its rules and persistence.
func (h ProductHandler) CreateProduct(c *gin.Context) {
	h.saveProduct(c, 0)
}

// UpdateProduct accepts an owner edit after parsing its product ID.
func (h ProductHandler) UpdateProduct(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	h.saveProduct(c, id)
}

// saveProduct parses transport input and maps catalog errors to HTTP statuses.
func (h ProductHandler) saveProduct(c *gin.Context, id int) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	var req productRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid product data"})
		return
	}
	product, err := h.Service.Save(c.Request.Context(), id, catalog.ProductInput{
		CategoryID: req.CategoryID, Name: req.Name, Slug: req.Slug, Description: req.Description, SKU: req.SKU,
		Price: req.Price, OldPrice: req.OldPrice, StockQuantity: req.StockQuantity,
		ExpectedStockQuantity: req.ExpectedStockQuantity, LowStockThreshold: req.LowStockThreshold,
		BrandTier: req.BrandTier, FrameType: req.FrameType, Gender: req.Gender,
		Material: req.Material, Color: req.Color, Size: req.Size,
		LensWidth: req.LensWidth, BridgeWidth: req.BridgeWidth, TempleLength: req.TempleLength,
		ImageURL: req.ImageURL, TryOnImageURL: req.TryOnImageURL, GalleryURLs: req.GalleryURLs, Shapes: req.Shapes,
		IsFeatured: req.IsFeatured, IsActive: req.IsActive,
		NeedsOwnerCheck: c.GetString("admin_role") != security.RoleOwner,
	})
	if err != nil {
		productError(c, err, "could not save product")
		return
	}
	if id == 0 {
		c.Set(middleware.ActionRecordKey, strconv.Itoa(product.ID))
	}
	h.learn(c, req.SuggestionID, id == 0, product)
	c.JSON(http.StatusOK, product)
}

// learn passes the saved boxes on. The product is already saved, so a failure is only logged. An edit never links a
// suggestion; it updates the one the product was made from.
func (h ProductHandler) learn(c *gin.Context, suggestionID int64, isNew bool, p models.Product) {
	if h.Lessons == nil {
		return
	}
	if !isNew {
		suggestionID = 0
	}
	if err := h.Lessons.Learn(c.Request.Context(), suggestionID, p.ID, autofill.Fields{
		Name: p.Name, Description: p.Description, CategoryID: p.CategoryID, FrameType: p.FrameType, Gender: p.Gender,
		Color: p.Color, Shapes: p.Shapes, Material: p.Material,
		LensWidth: p.LensWidth, BridgeWidth: p.BridgeWidth, TempleLength: p.TempleLength,
	}); err != nil {
		_ = c.Error(err)
	}
}

// DeleteProduct removes a product after the owner route has authenticated the caller.
func (h ProductHandler) DeleteProduct(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	if err := h.Service.Delete(c.Request.Context(), id); err != nil {
		productError(c, err, "could not delete product")
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}

// PatchProductStatus changes publication without changing product price or stock.
func (h ProductHandler) PatchProductStatus(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		IsActive *bool `json:"is_active"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.IsActive == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "is_active is required"})
		return
	}
	if err := h.Service.SetActive(c.Request.Context(), id, *req.IsActive); err != nil {
		productError(c, err, "could not update status")
		return
	}
	c.JSON(http.StatusOK, gin.H{"updated": true})
}

// productID rejects malformed route IDs before catalog work begins.
func productID(c *gin.Context) (int, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid product id"})
		return 0, false
	}
	return id, true
}

// productError exposes expected catalog outcomes while keeping storage details private.
func productError(c *gin.Context, err error, fallback string) {
	switch {
	case errors.Is(err, catalog.ErrInvalidFilter):
		c.JSON(http.StatusBadRequest, gin.H{"error": "price range or sort is not valid"})
	case errors.Is(err, catalog.ErrUnavailable):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database is not connected"})
	case errors.Is(err, catalog.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "product not found"})
	case errors.Is(err, catalog.ErrStaleStock):
		c.JSON(http.StatusConflict, gin.H{"error": "product stock changed; reload and retry"})
	case errors.Is(err, catalog.ErrCategoryRequired):
		c.JSON(http.StatusBadRequest, gin.H{"error": "Please select a category."})
	case errors.Is(err, catalog.ErrNamePriceRequired):
		c.JSON(http.StatusBadRequest, gin.H{"error": "product name and price are required"})
	case errors.Is(err, catalog.ErrNegativeStock):
		c.JSON(http.StatusBadRequest, gin.H{"error": "stock quantity cannot be negative"})
	case errors.Is(err, catalog.ErrInvalidStock):
		c.JSON(http.StatusBadRequest, gin.H{"error": "stock must be between 0 and 100000"})
	case errors.Is(err, catalog.ErrInvalidThreshold):
		c.JSON(http.StatusBadRequest, gin.H{"error": "low-stock alert must be between 0 and 100000"})
	case errors.Is(err, catalog.ErrExpectedStockMissing):
		c.JSON(http.StatusBadRequest, gin.H{"error": "expected stock quantity is required"})
	case errors.Is(err, catalog.ErrInvalidVariant):
		c.JSON(http.StatusBadRequest, gin.H{"error": "valid SKU, color, size, price and stock are required"})
	case errors.Is(err, catalog.ErrDuplicateVariant):
		c.JSON(http.StatusConflict, gin.H{"error": "another product already has this name, SKU, or colour and size"})
	case errors.Is(err, catalog.ErrInvalidGallery):
		c.JSON(http.StatusBadRequest, gin.H{"error": "add up to 6 extra photos, uploaded here"})
	case errors.Is(err, catalog.ErrInvalidShape):
		c.JSON(http.StatusBadRequest, gin.H{"error": "choose shapes from the list"})
	case errors.Is(err, catalog.ErrHasVariants):
		c.JSON(http.StatusConflict, gin.H{"error": "remove variants before deleting this product"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": fallback})
	}
}
