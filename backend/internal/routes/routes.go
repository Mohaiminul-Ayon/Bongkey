package routes

import (
	"fmt"
	"strings"

	"bongkey/backend/internal/assistant"
	"bongkey/backend/internal/audit"
	"bongkey/backend/internal/auth"
	"bongkey/backend/internal/autofill"
	"bongkey/backend/internal/banners"
	"bongkey/backend/internal/callbacks"
	"bongkey/backend/internal/catalog"
	"bongkey/backend/internal/config"
	"bongkey/backend/internal/coupons"
	"bongkey/backend/internal/couriercash"
	"bongkey/backend/internal/customers"
	"bongkey/backend/internal/dashboard"
	"bongkey/backend/internal/database"
	"bongkey/backend/internal/delivery"
	"bongkey/backend/internal/emailotp"
	"bongkey/backend/internal/handlers"
	"bongkey/backend/internal/lens"
	"bongkey/backend/internal/lensquotes"
	"bongkey/backend/internal/mail"
	"bongkey/backend/internal/middleware"
	"bongkey/backend/internal/notifications"
	"bongkey/backend/internal/orders"
	"bongkey/backend/internal/payments"
	"bongkey/backend/internal/returns"
	"bongkey/backend/internal/security"
	"bongkey/backend/internal/shop"

	"github.com/gin-gonic/gin"
)

// logWithoutQuery formats one access-log line with the request ID and without the query string,
// because admin searches carry customer phone numbers.
func logWithoutQuery(p gin.LogFormatterParams) string {
	path, _, _ := strings.Cut(p.Path, "?")
	id, _ := p.Keys[middleware.RequestIDKey].(string)
	return fmt.Sprintf("[GIN] %v | %3d | %13v | %15s | %s | %-7s %s\n%s",
		p.TimeStamp.Format("2006/01/02 - 15:04:05"), p.StatusCode, p.Latency, p.ClientIP, id, p.Method, path, p.ErrorMessage)
}

// SetupRouter configures direct-client trust and registers routes for later HTTP requests.
func SetupRouter(cfg config.Config) *gin.Engine {
	router := gin.New()
	// Order matters: RequestID first so both read the ID; the logger wraps Recovery so a recovered panic is still logged as a 500.
	router.Use(middleware.RequestID(), gin.LoggerWithFormatter(logWithoutQuery), middleware.Recovery(gin.DefaultErrorWriter))
	// Rate limits count per ClientIP, so only the header named in the config is believed; forwarded lists never are.
	router.TrustedPlatform = cfg.ClientIPHeader
	if err := router.SetTrustedProxies(nil); err != nil {
		panic("disable trusted proxies: " + err.Error())
	}
	router.Use(middleware.CORS(cfg.FrontendOrigins))
	router.Static("/uploads", cfg.ProjectRoot+"/backend/uploads")
	// Prescriptions live outside /uploads so the public static route can never serve them.
	prescriptions := lens.PrescriptionStore{Dir: cfg.PrescriptionDir}
	lensReview := handlers.LensReviewHandler{Service: orders.LensReviewService{Store: orders.PostgresLensReviewStore{DB: database.DB}, Files: prescriptions}, Files: prescriptions}
	shopService := shop.New(database.DB, cfg)
	shopHandler := handlers.ShopHandler{Service: shopService}
	orderAccess := handlers.OrderAccessHandler{Shop: shopService.Printed, Service: orders.AccessService{
		Reader:           orders.PostgresReader{DB: database.DB},
		EmailProofSecret: cfg.JWTSecret,
		// shortcut: shares the login limiter's table (keys are HMACs with their own "order-track-ip" kind, so budgets never mix); give tracking its own table if limits need tuning separately.
		Limiter: auth.PostgresLoginLimiter{DB: database.DB},
	}}
	mailer := mail.New(cfg)
	// Emails are queued in the database after each change commits and sent by the worker that serve starts.
	notifier := notifications.Service{Store: notifications.PostgresStore{DB: database.DB}, Orders: orderAccess.Service, Alerts: shopService.OwnerAlerts, SiteURL: cfg.SiteURL}
	// Same shared limiter table as tracking, with its own "order-numbers-ip" key kind.
	orderAccess.Numbers = orders.OrderNumberService{Orders: orders.PostgresReader{DB: database.DB}, Sender: notifier, Limiter: auth.PostgresLoginLimiter{DB: database.DB}, Secret: cfg.JWTSecret}
	callbackHandler := handlers.CallbackHandler{Service: callbacks.Service{Store: callbacks.PostgresStore{DB: database.DB}, Limiter: auth.PostgresLoginLimiter{DB: database.DB}, Notifier: notifier, Secret: cfg.JWTSecret}}
	returnsHandler := handlers.ReturnsHandler{Orders: orderAccess.Service,
		Service: returns.Service{Store: returns.PostgresStore{DB: database.DB}, Photos: lens.PrescriptionStore{Dir: cfg.ReturnPhotoDir}, Notifier: notifier}}
	paymentService := payments.Service{Store: payments.PostgresStore{DB: database.DB}, Notifier: notifier}
	paymentHandler := handlers.PaymentHandler{Service: paymentService, Orders: orderAccess.Service}
	checkout := handlers.CheckoutHandler{Service: orders.CheckoutService{
		Store:            orders.PostgresCheckoutStore{DB: database.DB},
		EmailProofSecret: cfg.JWTSecret,
		OrderTokenSecret: cfg.JWTSecret,
		Prescriptions:    prescriptions,
		PaymentOptions:   paymentService,
		Notifier:         notifier,
		// Same shared limiter table as tracking, with its own "checkout-phone" and "checkout-ip" key kinds.
		Limiter: auth.PostgresLoginLimiter{DB: database.DB},
	}}
	// Same shared limiter table as tracking, with its own "coupon-check-ip" key kind.
	// Same shared limiter table as coupons, with its own "lens-quote-ip" key kind.
	lensQuotes := handlers.LensQuoteHandler{Service: lensquotes.Service{Store: lensquotes.PostgresRepository{DB: database.DB}, Limiter: auth.PostgresLoginLimiter{DB: database.DB}, KeySecret: cfg.JWTSecret}}
	// Same shared limiter table as coupons, with its own "assistant-ip" key kind. The API key stays here; browsers get
	// only a single-use token whose setup is locked.
	assistantHandler := handlers.AssistantHandler{Service: assistant.Service{
		HasKey: cfg.GeminiAPIKey != "", Settings: shopService.AssistantNow, VisitorLimit: cfg.AssistantVisitorLimit, KeySecret: cfg.JWTSecret,
		Visitors: auth.PostgresLoginLimiter{DB: database.DB}, Daily: assistant.PostgresDailyCounter{DB: database.DB},
		Tokens: assistant.GeminiTokens{APIKey: cfg.GeminiAPIKey},
	}}
	couponHandler := handlers.CouponHandler{Service: coupons.Service{Store: coupons.PostgresRepository{DB: database.DB}, Limiter: auth.PostgresLoginLimiter{DB: database.DB}, KeySecret: cfg.JWTSecret}}
	deliverySettings := handlers.DeliverySettingsHandler{Service: delivery.Service{Store: delivery.PostgresRepository{DB: database.DB}}}
	emailCodes := handlers.EmailOTPHandler{Service: emailotp.Service{
		Store:    emailotp.PostgresStore{DB: database.DB},
		Sender:   emailotp.CodeMailer{Mail: mailer},
		Secret:   cfg.JWTSecret,
		TestCode: cfg.EmailTestCode,
	}}
	adminService := auth.Service{Repository: auth.PostgresRepository{DB: database.DB}, Limiter: auth.PostgresLoginLimiter{DB: database.DB}, JWTSecret: cfg.JWTSecret}
	// Same shared limiter table as the login, with its own "admin-password" key kind.
	adminHandler := handlers.AdminHandler{Service: adminService, Passwords: auth.PasswordService{Accounts: auth.PostgresRepository{DB: database.DB}, Store: auth.PostgresRepository{DB: database.DB}, Limiter: auth.PostgresLoginLimiter{DB: database.DB}, Secret: cfg.JWTSecret}}
	// Same shared limiter table as the login, with its own "staff-invite-ip" key kind.
	staffAccounts := handlers.StaffHandler{Service: auth.StaffService{Store: auth.PostgresRepository{DB: database.DB}, Limiter: auth.PostgresLoginLimiter{DB: database.DB}, Secret: cfg.JWTSecret}}
	productAutofill := autofill.Service{
		HasKey: cfg.GeminiAPIKey != "", Settings: shopService.AutofillNow, UploadDir: cfg.ProjectRoot + "/backend/uploads/products",
		Store: autofill.PostgresStore{DB: database.DB}, Categories: catalog.PostgresCategoryRepository{DB: database.DB}, Model: autofill.Gemini{APIKey: cfg.GeminiAPIKey},
	}
	autofillHandler := handlers.AutofillHandler{Service: productAutofill}
	presets := handlers.PresetHandler{Service: catalog.PresetService{Store: catalog.PostgresPresetStore{DB: database.DB}}}
	products := handlers.ProductHandler{Service: catalog.ProductService{
		Repository: catalog.PostgresProductRepository{DB: database.DB},
	}, Lessons: productAutofill}
	stock := handlers.StockHandler{Service: catalog.StockService{Store: catalog.PostgresProductRepository{DB: database.DB}}}
	lensPackages := handlers.LensHandler{Service: lens.Service{Repository: lens.PostgresRepository{DB: database.DB}}}
	categories := handlers.CategoryHandler{Service: catalog.CategoryService{Repository: catalog.PostgresCategoryRepository{DB: database.DB}}}
	shapes := handlers.ShapeHandler{Service: catalog.ShapeService{Store: catalog.PostgresShapeStore{DB: database.DB}}}
	bannerHandler := handlers.BannerHandler{Service: banners.Service{Store: banners.PostgresStore{DB: database.DB}}}
	customerService := customers.Service{
		Store: customers.PostgresStore{DB: database.DB},
		// shortcut: shares the login limiter's table (HMAC keys with their own "customer-link" kind); split it if limits need separate tuning.
		Limiter: auth.PostgresLoginLimiter{DB: database.DB},
		Secret:  cfg.JWTSecret,
	}
	if cfg.GoogleClientID != "" {
		customerService.Google = security.GoogleVerifier{ClientID: cfg.GoogleClientID, Keys: &security.GoogleKeys{}}
	}
	customerAccount := handlers.CustomerHandler{Service: customerService, SecureCookie: cfg.AppEnv != "development"}
	orderList := handlers.OrderListHandler{Reader: orders.PostgresReader{DB: database.DB}}
	orderFulfillment := handlers.OrderFulfillmentHandler{Service: orders.FulfillmentService{
		Store:    orders.PostgresFulfillmentStore{DB: database.DB},
		Notifier: notifier,
	}, Tracking: orders.TrackingService{Store: orders.PostgresFulfillmentStore{DB: database.DB}},
		Emails: orders.EmailConfirmationService{Store: orders.PostgresFulfillmentStore{DB: database.DB}, Notifier: notifier},
		Notes:  orders.StaffNoteService{Store: orders.PostgresFulfillmentStore{DB: database.DB}}}

	orderContact := handlers.OrderContactHandler{Service: orders.ContactService{Store: orders.PostgresFulfillmentStore{DB: database.DB}}}
	missingStock := handlers.MissingStockHandler{Service: orders.MissingStockService{Store: orders.PostgresFulfillmentStore{DB: database.DB}}}
	courierCash := handlers.CourierCashHandler{Service: couriercash.Service{Store: couriercash.PostgresStore{DB: database.DB}}}

	router.GET("/health", handlers.Health)
	router.POST("/api/admin/login", adminHandler.Login)
	router.POST("/api/admin/accept-invite", staffAccounts.Accept)
	router.POST("/api/admin/reset-password", adminHandler.ResetPassword)

	router.GET("/api/products", products.ListProducts)
	router.GET("/api/products/featured", products.ListFeaturedProducts)
	router.GET("/api/products/:slug", products.GetProduct)
	router.GET("/api/products/:slug/lens-packages", lensPackages.ListForProduct)
	router.GET("/api/assistant/frames", products.SearchFrames)
	router.GET("/api/assistant", assistantHandler.Status)
	router.POST("/api/assistant/session", assistantHandler.Start)
	router.GET("/api/categories", categories.ListCategories)
	router.GET("/api/frame-shapes", shapes.List)
	router.GET("/api/banners", bannerHandler.Showing)
	router.GET("/api/shop", shopHandler.Public)
	router.GET("/api/delivery-settings", deliverySettings.Get)
	// OptionalCustomer never blocks checkout; it only lets a signed-in customer's order show in "My orders".
	router.POST("/api/orders", middleware.OptionalCustomer(customerService), checkout.CreateOrder)
	router.POST("/api/track", orderAccess.TrackOrder)
	router.POST("/api/coupons/check", couponHandler.Check)
	router.POST("/api/lens-quotes/check", lensQuotes.Check)
	router.POST("/api/track/order-numbers", orderAccess.SendOrderNumbers)
	router.POST("/api/callback-requests", callbackHandler.Create)
	router.POST("/api/orders/:id/returns", returnsHandler.CreateFromOrderPage)
	router.POST("/api/track/returns", returnsHandler.CreateFromTrack)
	router.GET("/api/orders/:id", orderAccess.GetOrder)
	router.GET("/api/orders/:id/invoice.pdf", orderAccess.GetInvoice)
	router.GET("/api/orders/:id/slip.pdf", orderAccess.GetSlip)
	router.GET("/api/payment-options", paymentHandler.PaymentOptions)
	router.GET("/api/orders/:id/payments", paymentHandler.GuestPayments)
	router.POST("/api/orders/:id/payments", paymentHandler.SubmitPayment)
	router.POST("/api/email-otp/request", emailCodes.Request)
	router.POST("/api/email-otp/verify", emailCodes.Verify)

	// CustomerCSRF guards every customer route, sign-in included; CustomerAuth then needs a session for the rest.
	customer := router.Group("/api/customer", middleware.CustomerCSRF())
	customer.POST("/google", customerAccount.SignIn)
	customer.POST("/login", customerAccount.Login)
	// Create account and forgot password share one step: the email code proves the email, then a password is set.
	customer.POST("/password", customerAccount.SetPassword)
	customer.POST("/logout", customerAccount.Logout)
	signedIn := customer.Group("", middleware.CustomerAuth(customerService))
	signedIn.GET("/me", customerAccount.Me)
	signedIn.PUT("/profile", customerAccount.UpdateProfile)
	signedIn.GET("/orders", customerAccount.Orders)
	signedIn.GET("/link-candidates", customerAccount.LinkCandidates)
	signedIn.POST("/link", customerAccount.Link)

	// staff routes are open to moderators and the owner. admin adds OwnerOnly, so a new route on admin is closed to
	// moderators unless someone deliberately moves it to staff. RecordActions needs the identity AdminAuth supplies.
	actions := audit.ActionStore{DB: database.DB}
	staff := router.Group("/api/admin", middleware.AdminAuth(adminService), middleware.RecordActions(actions))
	admin := staff.Group("", middleware.OwnerOnly())
	uploads := handlers.UploadHandler{RootDir: cfg.ProjectRoot}
	staff.GET("/me", adminHandler.Me)
	staff.PUT("/password", adminHandler.ChangePassword)
	admin.GET("/settings", shopHandler.Admin)
	admin.PUT("/settings/:id", shopHandler.Save)
	auditLog := handlers.AuditHandler{Reader: audit.Reader{DB: database.DB}, Actions: actions}
	admin.GET("/audit", auditLog.List)
	admin.GET("/actions", auditLog.ListActions)
	admin.GET("/staff", staffAccounts.List)
	admin.POST("/staff", staffAccounts.Add)
	admin.POST("/staff/:id/link", staffAccounts.NewLink)
	admin.DELETE("/staff/:id", staffAccounts.Remove)
	staff.POST("/uploads/product-image", uploads.ProductImage)
	admin.POST("/uploads/try-on-mockup", uploads.TryOnMockup)
	admin.POST("/uploads/banner-image", uploads.BannerImage)
	admin.POST("/uploads/banner-video", uploads.BannerVideo)
	admin.GET("/banners", bannerHandler.AdminList)
	admin.POST("/banners", bannerHandler.Create)
	admin.PUT("/banners/order", bannerHandler.Reorder)
	admin.PUT("/banners/:id", bannerHandler.Update)
	admin.DELETE("/banners/:id", bannerHandler.Delete)
	admin.PUT("/notice", bannerHandler.SetNotice)
	staff.GET("/products", products.AdminListProducts)
	// A moderator may add a product, but it stays hidden until the owner checks the price and shows it.
	staff.POST("/products", products.CreateProduct)
	staff.GET("/product-autofill", autofillHandler.Status)
	staff.POST("/product-autofill", autofillHandler.Suggest)
	staff.POST("/product-voice", autofillHandler.Voice)
	staff.GET("/product-presets", presets.List)
	admin.PUT("/product-presets", presets.Save)
	admin.DELETE("/product-presets/:id", presets.Delete)
	staff.GET("/products/:id/variants", products.ListVariants)
	staff.GET("/products/:id/stock-history", stock.History)
	staff.GET("/stock/low", stock.LowStock)
	staff.PUT("/products/:id/stock", stock.SetStock)
	admin.POST("/products/:id/variants", products.CreateVariant)
	admin.PUT("/products/:id", products.UpdateProduct)
	admin.DELETE("/products/:id", products.DeleteProduct)
	admin.PATCH("/products/:id/status", products.PatchProductStatus)
	admin.GET("/categories", categories.ListCategories)
	admin.POST("/categories", categories.CreateCategory)
	admin.PUT("/frame-shapes/:shape", shapes.SetImage)
	admin.PUT("/categories/:id", categories.UpdateCategory)
	admin.DELETE("/categories/:id", categories.DeleteCategory)
	staff.GET("/orders", orderList.ListOrders)
	staff.POST("/orders", checkout.CreateStaffOrder)
	admin.GET("/orders/export.csv", orderList.ExportOrders)
	admin.GET("/customers", orderList.Buyers)
	staff.GET("/orders/:id", orderAccess.GetAdminOrder)
	staff.GET("/orders/:id/invoice.pdf", orderAccess.GetAdminInvoice)
	staff.PATCH("/orders/:id/status", orderFulfillment.ChangeStatus)
	staff.PUT("/orders/:id/tracking", orderFulfillment.SetTracking)
	staff.PUT("/orders/:id/email-confirmed", orderFulfillment.SetEmailConfirmed)
	staff.PUT("/orders/:id/note", orderFulfillment.SetStaffNote)
	staff.GET("/orders/:id/events", orderContact.Events)
	staff.POST("/orders/:id/calls", orderContact.RecordCall)
	staff.PUT("/orders/:id/address", orderContact.UpdateAddress)
	staff.POST("/orders/:id/items/:itemId/not-in-stock", missingStock.MarkMissing)
	staff.DELETE("/orders/:id/items/:itemId/not-in-stock", missingStock.MarkFound)
	admin.POST("/orders/:id/refund", missingStock.SaveRefund)
	admin.GET("/courier-cash", courierCash.Overview)
	admin.POST("/courier-cash", courierCash.Record)
	admin.DELETE("/courier-cash/:id", courierCash.Remove)
	staff.GET("/todo", handlers.TodoHandler{Reader: dashboard.Reader{DB: database.DB}}.Counts)
	admin.GET("/totals", handlers.TotalsHandler{Reader: dashboard.Reader{DB: database.DB}}.Totals)
	admin.GET("/best-sellers", handlers.BestSellersHandler{Reader: dashboard.Reader{DB: database.DB}}.BestSellers)
	staff.POST("/orders/:id/advance-received", lensReview.MarkAdvanceReceived)
	staff.PATCH("/orders/:id/items/:itemId/prescription-status", lensReview.SetPrescriptionStatus)
	staff.PATCH("/orders/:id/items/:itemId/lens-price", lensReview.SetLensPrice)
	staff.GET("/orders/:id/items/:itemId/prescription", lensReview.Prescription)
	staff.POST("/orders/:id/items/:itemId/prescription", lensReview.AttachPrescription)
	admin.PUT("/delivery-settings", deliverySettings.Update)
	admin.GET("/coupons", couponHandler.AdminList)
	admin.POST("/coupons", couponHandler.Create)
	admin.PUT("/coupons/:id", couponHandler.Update)
	admin.DELETE("/coupons/:id", couponHandler.Delete)
	admin.GET("/lens-packages", lensPackages.AdminListPackages)
	admin.POST("/lens-packages", lensPackages.CreatePackage)
	admin.PUT("/lens-packages/:id", lensPackages.UpdatePackage)
	staff.GET("/payments", paymentHandler.AdminPayments)
	staff.POST("/payments/:id/approve", paymentHandler.ApprovePayment)
	staff.POST("/payments/:id/reject", paymentHandler.RejectPayment)
	staff.GET("/orders/:id/payments", paymentHandler.AdminOrderPayments)
	admin.GET("/payment-methods/:code", paymentHandler.PaymentMethod)
	staff.GET("/callback-requests", callbackHandler.AdminList)
	staff.GET("/returns", returnsHandler.AdminList)
	staff.PATCH("/returns/:id", returnsHandler.Update)
	admin.POST("/returns/:id/refund", returnsHandler.RecordRefund)
	staff.GET("/returns/:id/photos/:index", returnsHandler.Photo)
	staff.POST("/callback-requests/:id/done", callbackHandler.MarkDone)
	staff.GET("/lens-quotes", lensQuotes.AdminList)
	staff.POST("/lens-quotes", lensQuotes.Create)
	staff.POST("/lens-quotes/:id/off", lensQuotes.SwitchOff)
	admin.PUT("/payment-methods/:code", paymentHandler.SavePaymentMethod)

	return router
}
