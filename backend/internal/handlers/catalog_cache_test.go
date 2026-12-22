package handlers

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"bongkey/backend/internal/catalog"
	"bongkey/backend/internal/models"
	"github.com/gin-gonic/gin"
)

// cacheCatalog answers catalog reads with empty data, or with err when it is set.
type cacheCatalog struct {
	catalog.ProductRepository
	catalog.ShapeStore
	err error
}

// List answers the product lists.
func (s cacheCatalog) List(context.Context, bool, bool, catalog.ListFilter) ([]models.Product, error) {
	return nil, s.err
}

// GetBySlug answers the product page.
func (s cacheCatalog) GetBySlug(context.Context, string) (models.Product, error) {
	return models.Product{}, s.err
}

// ListVariants answers the product page's options.
func (s cacheCatalog) ListVariants(context.Context, int, bool) ([]models.Product, error) {
	return nil, s.err
}

// ShapeImages answers the shape tiles.
func (s cacheCatalog) ShapeImages(context.Context) (map[string]catalog.Shape, error) {
	return nil, s.err
}

// TestCatalogCacheOnlyCoversPublicSuccess keeps errors out of browser caches and the staff list always fresh.
func TestCatalogCacheOnlyCoversPublicSuccess(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, failure := range []error{nil, errors.New("database down")} {
		store := cacheCatalog{err: failure}
		products := ProductHandler{Service: catalog.ProductService{Repository: store}}
		router := gin.New()
		router.GET("/products", products.ListProducts)
		router.GET("/products/:slug", products.GetProduct)
		router.GET("/shapes", ShapeHandler{Service: catalog.ShapeService{Store: store}}.List)
		// Stands in for AdminAuth, which marks every staff answer no-store before the handler runs.
		router.GET("/staff", func(c *gin.Context) { c.Header("Cache-Control", "no-store") }, products.AdminListProducts)
		public := "private, max-age=60"
		if failure != nil {
			public = ""
		}
		for path, want := range map[string]string{"/products": public, "/products/round": public, "/shapes": public, "/staff": "no-store"} {
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			if got := response.Header().Get("Cache-Control"); got != want || (response.Code == http.StatusOK) != (failure == nil) {
				t.Errorf("%s with error %v: status %d, Cache-Control %q, want %q", path, failure, response.Code, got, want)
			}
		}
	}
}
