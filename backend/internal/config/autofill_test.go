package config

import "testing"

// TestAutofillSettingsFailClosed refuses to start autofill without a key or with an unusable daily limit.
func TestAutofillSettingsFailClosed(t *testing.T) {
	for _, test := range []struct {
		name, enabled, key, limit string
		ok, wantOn                bool
		wantLimit                 int
	}{
		{"off by default", "", "", "", true, false, 100},
		{"on with a key", "true", "synthetic-key", "20", true, true, 20},
		{"on without a key", "true", "", "", false, false, 0},
		{"unknown switch value", "yes", "synthetic-key", "", false, false, 0},
		{"zero limit", "false", "", "0", false, false, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("AUTOFILL_ENABLED", test.enabled)
			t.Setenv("AUTOFILL_DAILY_LIMIT", test.limit)
			cfg := Config{GeminiAPIKey: test.key}
			err := cfg.loadAutofill()
			if (err == nil) != test.ok {
				t.Fatalf("loadAutofill error = %v, want ok %v", err, test.ok)
			}
			if test.ok && (cfg.AutofillEnabled != test.wantOn || cfg.AutofillDailyLimit != test.wantLimit) {
				t.Fatalf("on %v limit %d, want %v %d", cfg.AutofillEnabled, cfg.AutofillDailyLimit, test.wantOn, test.wantLimit)
			}
		})
	}
}
