package main

import (
	"log"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/getsentry/sentry-go"
	sentrygin "github.com/getsentry/sentry-go/gin"
	"github.com/gin-gonic/gin"
	"github.com/ireuven89/routewise/internal/api"
	"github.com/ireuven89/routewise/internal/api/handlers"
	"github.com/ireuven89/routewise/internal/api/middleware"
	"github.com/ireuven89/routewise/internal/config"
	"github.com/ireuven89/routewise/internal/models"
	"github.com/ireuven89/routewise/internal/repository"
	"github.com/ireuven89/routewise/internal/service"
	"github.com/ireuven89/routewise/services"
	"github.com/joho/godotenv"
)

func main() {

	// Load environment variables
	if err := godotenv.Overload(); err != nil {
		log.Println("No .env file found")
	}

	// Initialize database
	db, err := config.InitDB()
	if err != nil {
		log.Fatal("Failed to connect to database:", err)
	}

	// Setup Gin router
	err = sentry.Init(sentry.ClientOptions{
		Dsn:         os.Getenv("SENTRY_DSN"),
		Environment: "production",
	})
	if err != nil {
		log.Printf("Sentry initialization failed: %v", err)
	}
	defer sentry.Flush(2 * time.Second)

	router := gin.Default()
	router.Use(sentrygin.New(sentrygin.Options{}))
	router.Use(middleware.Cors())

	//init repositories
	fileRepo := repository.NewFileRepository(db)
	otpRepo := repository.NewOTPRepository(db)
	workerRepo := repository.NewWorkerRepository(db)
	organizationUser := repository.NewUserRepository(db)
	customerRepo := repository.NewCustomerRepository(db)
	jobRepo := repository.NewJobRepository(db, customerRepo)
	orgRepo := repository.NewOrganizationRepository(db)
	serviceRequestRepo := repository.NewServiceRequestRepository(db, customerRepo, jobRepo)
	serviceRequestNotificationRepo := repository.NewServiceRequestNotificationRepository(db)
	paymentRepo := repository.NewPaymentRepository(db)
	feeStatementRepo := repository.NewFeeStatementRepository(db)

	//initialize services
	s3Service, err := services.NewS3Service()
	var documentStore service.DocumentStore // stays nil without storage, so uploads fail cleanly
	if err != nil {
		log.Printf("File storage unavailable: %v", err)
	} else {
		documentStore = s3Service
	}
	credentialService := service.NewCredentialService(repository.NewCredentialRepository(db), documentStore)
	authService := service.NewAuthService(workerRepo, otpRepo, organizationUser, orgRepo)
	notificationService := service.NewTwilioNotificationService()

	// Initialize Google Maps geocoding service
	googleMapsAPIKey := os.Getenv("GOOGLE_MAPS_API_KEY")
	geocodingService := service.NewGeocodingService(googleMapsAPIKey)

	workerService := service.NewWorkerService(workerRepo, geocodingService)
	jobService := service.NewJobService(jobRepo, workerRepo)
	customerService := service.NewCustomerService(customerRepo, geocodingService)
	providerService := service.NewProviderService(orgRepo)
	frontendBaseURL := os.Getenv("FRONTEND_BASE_URL")
	// Payments: ManualGateway until a payment provider (PayMe) is integrated.
	paymentService := service.NewPaymentService(paymentRepo, jobRepo, service.ManualGateway{})
	billingService := service.NewBillingService(feeStatementRepo, billingConfigFromEnv(frontendBaseURL))
	serviceRequestService := service.NewServiceRequestService(serviceRequestRepo, serviceRequestNotificationRepo, notificationService, frontendBaseURL)

	// Initialize handlers
	authHandler := handlers.NewAuthHandler(authService)
	jobHandler := handlers.NewJobHandler(jobService)
	customerHandler := handlers.NewCustomerHandler(customerService)
	technicianHandler := handlers.NewWorkerHandler(workerService)
	technicianHandler.Credentials = credentialService
	filesHandler := handlers.NewFileHandler(fileRepo, jobRepo, s3Service)
	healthHandler := handlers.NewHealthHandler(db)

	// Initialize geocoding handler with frontend API key
	googleMapsFrontendAPIKey := os.Getenv("GOOGLE_MAPS_FRONTEND_API_KEY")
	geocodingHandler := handlers.NewGeocodingHandler(googleMapsFrontendAPIKey)
	providerHandler := handlers.NewProviderHandler(providerService, googleMapsFrontendAPIKey)
	dashboardHandler := handlers.NewDashboardHandler(jobService)
	serviceRequestHandler := handlers.NewServiceRequestHandler(serviceRequestService, frontendBaseURL)
	paymentHandler := handlers.NewPaymentHandler(paymentService)
	platformAdmins := middleware.ParsePlatformAdmins(os.Getenv("PLATFORM_ADMIN_EMAILS"))
	billingHandler := handlers.NewBillingHandler(billingService, platformAdmins)
	authHandler.PlatformAdmins = platformAdmins

	h := handlers.NewHandlers(
		authHandler,
		jobHandler,
		customerHandler,
		technicianHandler,
		filesHandler,
		healthHandler,
		geocodingHandler,
		providerHandler,
		dashboardHandler,
		serviceRequestHandler,
		paymentHandler,
		billingHandler,
		handlers.NewCredentialHandler(credentialService),
		handlers.NewAdminDashboardHandler(service.NewAdminDashboardService(repository.NewAdminDashboardRepository(db))),
	)

	// Setup routes
	api.SetupRoutes(router, *h)

	// Start server
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	log.Printf("Server starting on port %s", port)
	if err = router.Run(":" + port); err != nil {
		log.Printf("Failed to start server: %v", err)
		log.Fatal(err)
	}
}

// billingConfigFromEnv reads the platform fee billing settings:
//
//	UNPAID_JOB_FLAG_DAYS              flag completed jobs with no payment after this many days (default 7)
//	UNPAID_JOB_FLAG_SINCE             YYYY-MM-DD; jobs completed before it are never flagged
//	PLATFORM_FEE_PAYMENT_INSTRUCTIONS how organizations pay RouteWise (shown with their statements)
//
// "Pay now" (paying a statement online) stays off until a payment provider is set as Checkout.
func billingConfigFromEnv(frontendBaseURL string) service.BillingConfig {
	cfg := service.BillingConfig{
		UnpaidAfterDays:     service.DefaultUnpaidAfterDays,
		PaymentInstructions: os.Getenv("PLATFORM_FEE_PAYMENT_INSTRUCTIONS"),
		// TODO(payme): set Checkout to a PayMe FeeCheckoutGateway (RouteWise's own merchant
		// account, card + Bit) once it is open; its webhook goes to /public/billing/webhooks/payme.
		CheckoutReturnURL: strings.TrimRight(frontendBaseURL, "/") + "/payments?fee_checkout=returned",
	}
	if v := os.Getenv("UNPAID_JOB_FLAG_DAYS"); v != "" {
		if days, err := strconv.Atoi(v); err == nil && days > 0 {
			cfg.UnpaidAfterDays = days
		} else {
			log.Printf("ignoring UNPAID_JOB_FLAG_DAYS=%q: want a positive number of days", v)
		}
	}
	if v := os.Getenv("UNPAID_JOB_FLAG_SINCE"); v != "" {
		if since, err := time.ParseInLocation("2006-01-02", v, models.BusinessZone); err == nil {
			cfg.UnpaidSince = &since
		} else {
			log.Printf("ignoring UNPAID_JOB_FLAG_SINCE=%q: want YYYY-MM-DD", v)
		}
	}
	return cfg
}
