package shop

import "bongkey/backend/internal/config"

// Start is the shop's first text, used until the owner saves a part. The server's settings fill in what only they know.
func Start(cfg config.Config) Settings {
	return Settings{
		Contact:   Contact{Phone: cfg.StorePhone, WhatsApp: cfg.StorePhone, About: "Eyeglasses and sunglasses with prescription lenses, delivered across Bangladesh."},
		Home:      startHome,
		Policy:    startPolicy,
		Assistant: Assistant{On: cfg.AssistantEnabled, DailyLimit: cfg.AssistantDailyLimit},
		Autofill:  Autofill{On: true, DailyLimit: 100},
		Alerts:    Alerts{Email: cfg.OwnerNotifyEmail, NewOrders: true},
	}
}

// startHome lists the home page's sections in their first order; the banner slides always come before them.
var startHome = []Section{
	{Key: "frames", Show: true, Title: "Find your", Accent: "frame", Items: []Item{
		{Title: "Trending"},
		{Title: "Campus", Type: "eyeglasses", MaxPrice: 1999},
		{Title: "Night out", Materials: "metal, titanium, steel"},
		{Title: "Sunny days", Type: "sunglasses"},
		{Title: "Under ৳1,700", MaxPrice: 1699},
	}},
	{Key: "people", Show: true, Items: []Item{
		{Title: "Men", Gender: "men", ImageURL: "/images/banners/look-sharp.jpg"},
		{Title: "Women", Gender: "women", ImageURL: "/images/home/for-her.jpg"},
	}},
	{Key: "lines", Show: true, Items: []Item{{Title: "See life clearly"}, {Title: "Frames for every face"}}},
	{Key: "spin", Show: true, Title: "Can’t pick?", Accent: "Spin it", Text: "She tries on a random frame. Like it? It is yours. Or just tell her what you want, in Bangla or English."},
	{Key: "shapes", Show: true, Title: "Find your", Accent: "shape"},
	{Key: "banner", Show: true},
	{Key: "sun", Show: true, Title: "Made for", Accent: "bright days", Text: "Sunglasses in shapes and tints for the Bangladesh sun.", Button: "Shop sunglasses", ImageURL: "/images/banners/look-sharp.jpg"},
	{Key: "promises", Show: true, Items: []Item{
		{Title: "Cash on delivery", Text: "For frames without lenses."},
		{Title: "{exchange_days}-day exchange", Text: "For frames without lenses."},
		{Title: "Wrong power?", Text: "If it is our mistake, we remake it free."},
		{Title: "A person checks", Text: "Every prescription, before we make the lenses."},
	}},
}

// startPolicy is the owner's return policy of 2026-12-14.
var startPolicy = Policy{ExchangeDays: 15, ProblemDays: 7, Sections: []PolicySection{
	{Title: "Check your parcel at delivery", Points: []string{
		"Please open the parcel in front of the delivery person.",
		"If something is wrong, hand it back right away. You pay nothing more, because you already paid for delivery once.",
	}},
	{Title: "If you refuse a good parcel", Points: []string{
		"If nothing is wrong and you refuse the parcel, the delivery charge you paid is not refunded.",
	}},
	{Title: "If your frame is out of stock", Points: []string{
		"If we can't find your frame after you order, you can wait for it or cancel. If you cancel, we refund everything you paid, delivery charge included.",
	}},
	{Title: "Exchange a frame (change of mind)", Points: []string{
		"You can exchange sunglasses or a frame without lenses for another one. Ask within {exchange_days} days of delivery and tell us why you want to change it.",
		"Each order can be exchanged once.",
		"Send your frame back to us first. We check that it is clean, with no scratches or damage, then call you to choose the new one.",
		"The new frame reaches you 5 to 7 days after that.",
		"A pricier frame: you pay the difference. A cheaper frame: the difference is not given back.",
		"A change of mind is an exchange only. We don't give the money back.",
	}},
	{Title: "Defect, wrong colour or wrong item", Points: []string{
		"Tell us within {problem_days} days of delivery what happened, with at least one photo. We replace the frame, or refund it if we can't.",
		"After {problem_days} days we can still exchange a frame without lenses, but not refund it.",
		"A refund is paid by bKash within 15 days of your request.",
	}},
	{Title: "Wrong lens power", Points: []string{
		"If you think the power doesn't match your prescription, tell us within {problem_days} days of delivery and send the glasses to us.",
		"We check them against the prescription on your order. If the mistake is ours, we remake the lenses free and pay the courier both ways.",
		"If the power matches your prescription, we send the same glasses back and you pay the courier both ways.",
	}},
	{Title: "Glasses with lenses", Points: []string{
		"Glasses with lenses are made for you, so they can't be exchanged for a change of mind.",
		"If the frame has a defect or is the wrong one, tell us within {problem_days} days. The lens price is taken off a refund.",
	}},
	{Title: "Courier charge", Points: []string{
		"If the mistake is ours (a defect, the wrong item or the wrong power), we pay the courier both ways.",
		"For a change of mind, you pay the courier both ways: sending your frame back and sending you the new one.",
		"The delivery charge you paid for the original order is not refunded, unless we had no stock.",
	}},
	{Title: "How to ask", Points: []string{
		"Open the return request page, enter your order number and the phone you ordered with, and tell us what you need.",
		"Tell us what happened and add photos. We call you to agree a solution, and you can chat with us on WhatsApp.",
	}},
}}
