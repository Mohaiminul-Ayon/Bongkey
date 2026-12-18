package config

import "testing"

// TestAssistantSettingsFailClosed refuses to start the assistant without a key or with an unusable daily limit.
func TestAssistantSettingsFailClosed(t *testing.T) {
	for _, test := range []struct {
		name, enabled, key, limit, visitor string
		ok, wantOn                         bool
		wantLimit, wantVisitor             int
	}{
		{"off by default", "", "", "", "", true, false, 200, 5},
		{"on with a key", "true", "synthetic-key", "50", "100", true, true, 50, 100},
		{"on without a key", "true", "", "", "", false, false, 0, 0},
		{"unknown switch value", "yes", "synthetic-key", "", "", false, false, 0, 0},
		{"zero limit", "false", "", "0", "", false, false, 0, 0},
		{"text limit", "false", "", "many", "", false, false, 0, 0},
		{"zero visitor limit", "false", "", "", "0", false, false, 0, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("ASSISTANT_ENABLED", test.enabled)
			t.Setenv("GEMINI_API_KEY", test.key)
			t.Setenv("ASSISTANT_DAILY_LIMIT", test.limit)
			t.Setenv("ASSISTANT_VISITOR_LIMIT", test.visitor)
			var cfg Config
			err := cfg.loadAssistant()
			if (err == nil) != test.ok {
				t.Fatalf("loadAssistant error = %v, want ok %v", err, test.ok)
			}
			if test.ok && (cfg.AssistantEnabled != test.wantOn || cfg.AssistantDailyLimit != test.wantLimit || cfg.AssistantVisitorLimit != test.wantVisitor) {
				t.Fatalf("on %v limits %d and %d, want %v %d %d", cfg.AssistantEnabled, cfg.AssistantDailyLimit, cfg.AssistantVisitorLimit, test.wantOn, test.wantLimit, test.wantVisitor)
			}
		})
	}
}
