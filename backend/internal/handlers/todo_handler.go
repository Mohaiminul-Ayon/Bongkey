package handlers

import (
	"context"
	"net/http"
	"time"

	"bongkey/backend/internal/dashboard"
	"github.com/gin-gonic/gin"
)

// todoReader is the count query used by TodoHandler.
type todoReader interface {
	Todo(ctx context.Context) (dashboard.Todo, error)
}

// TodoHandler gives staff the waiting-work counts for the dashboard and menu badges; routes put it behind AdminAuth.
type TodoHandler struct{ Reader todoReader }

// Counts returns how many orders, payments, call-backs and returns are waiting.
func (h TodoHandler) Counts(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	todo, err := h.Reader.Todo(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load the to-do counts"})
		return
	}
	c.JSON(http.StatusOK, todo)
}

// totalsReader is the sales query used by TotalsHandler.
type totalsReader interface {
	Totals(ctx context.Context, now time.Time) (dashboard.Periods, error)
}

// TotalsHandler gives staff the sales and money totals for the dashboard; routes put it behind AdminAuth.
type TotalsHandler struct{ Reader totalsReader }

// Totals returns today's, the last 7 days' and this month's totals.
func (h TotalsHandler) Totals(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	totals, err := h.Reader.Totals(c.Request.Context(), time.Now())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load the totals"})
		return
	}
	c.JSON(http.StatusOK, totals)
}

// bestSellersReader is the top-sellers query used by BestSellersHandler.
type bestSellersReader interface {
	BestSellers(ctx context.Context, now time.Time) (dashboard.BestSellerPeriods, error)
}

// BestSellersHandler gives staff the top frames and lens packages for the dashboard; routes put it behind AdminAuth.
type BestSellersHandler struct{ Reader bestSellersReader }

// BestSellers returns the last 30 days' and this month's top frames and lens packages.
func (h BestSellersHandler) BestSellers(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	best, err := h.Reader.BestSellers(c.Request.Context(), time.Now())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load the best sellers"})
		return
	}
	c.JSON(http.StatusOK, best)
}
