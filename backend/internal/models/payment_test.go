package models

import "testing"

func TestPlatformFee(t *testing.T) {
	tests := []struct {
		name   string
		amount int64
		bps    int
		want   int64
	}{
		{"zero amount", 0, 500, 0},
		{"negative amount", -1000, 500, 0},
		{"zero bps", 10000, 0, 0},
		{"negative bps", 10000, -100, 0},
		{"exact 5%", 10000, 500, 500},
		{"half rounds up", 45050, 500, 2253}, // 2252.5 -> 2253
		{"below half rounds down", 45049, 500, 2252},
		{"tiny amount rounds to zero", 9, 500, 0}, // 0.45
		{"tiny amount rounds up", 10, 500, 1},     // 0.5
		{"100% fee", 12345, 10000, 12345},
		{"default rate on 1 shekel", 100, DefaultPlatformFeeBps, 5},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := PlatformFee(tt.amount, tt.bps); got != tt.want {
				t.Errorf("PlatformFee(%d, %d) = %d, want %d", tt.amount, tt.bps, got, tt.want)
			}
		})
	}
}

func TestPayment_NetAmount(t *testing.T) {
	p := &Payment{AmountAgorot: 10000, RefundedAgorot: 2500}
	if got := p.NetAmount(); got != 7500 {
		t.Errorf("NetAmount = %d, want 7500", got)
	}
}

func TestPayment_WithSplit(t *testing.T) {
	tests := []struct {
		name     string
		status   PaymentStatus
		amount   int64
		refunded int64
		wantFee  int64
		wantNet  int64
	}{
		{"pending shows the fee up front", PaymentPending, 10000, 0, 500, 9500},
		{"paid", PaymentPaid, 10000, 0, 500, 9500},
		{"paid with partial refund charges fee on remainder", PaymentPaid, 10000, 4000, 300, 5700},
		{"fully refunded carries no fee", PaymentRefunded, 10000, 10000, 0, 0},
		{"failed carries nothing", PaymentFailed, 10000, 0, 0, 0},
		{"cancelled carries nothing", PaymentCancelled, 10000, 0, 0, 0},
		{"half-up rounding on split", PaymentPaid, 45050, 0, 2253, 42797},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			p := &Payment{
				Status: tt.status, AmountAgorot: tt.amount, RefundedAgorot: tt.refunded,
				PlatformFeeBps: 500,
				// stale derived values must be overwritten
				PlatformFeeAgorot: 999, ProviderNetAgorot: 999,
			}
			got := p.WithSplit()
			if got != p {
				t.Fatal("WithSplit should return the receiver")
			}
			if p.PlatformFeeAgorot != tt.wantFee || p.ProviderNetAgorot != tt.wantNet {
				t.Errorf("fee/net = %d/%d, want %d/%d", p.PlatformFeeAgorot, p.ProviderNetAgorot, tt.wantFee, tt.wantNet)
			}
		})
	}
}

func TestPaymentMethod_Valid(t *testing.T) {
	for _, m := range []PaymentMethod{MethodBit, MethodCard, MethodCash, MethodBankTransfer, MethodOther} {
		if !m.Valid() {
			t.Errorf("%q should be valid", m)
		}
	}
	for _, m := range []PaymentMethod{"", "paypal", "BIT", "bank transfer"} {
		if m.Valid() {
			t.Errorf("%q should be invalid", m)
		}
	}
}
