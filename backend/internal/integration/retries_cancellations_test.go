//go:build integration

package integration

import (
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"
)

// Everyone in this file is around Mitzpe Ramon, a separate spot per test.

func atOnce(n int, f func(i int) int) map[int]int {
	statuses := make([]int, n)
	var wg sync.WaitGroup
	for i := range statuses {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			statuses[i] = f(i)
		}(i)
	}
	wg.Wait()
	counts := map[int]int{}
	for _, s := range statuses {
		counts[s]++
	}
	return counts
}

func countSQL(t *testing.T, query string, args ...interface{}) int {
	t.Helper()
	var n int
	if err := testDB.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func customerAction(t *testing.T, token, action string) int {
	t.Helper()
	return doJSON(t, http.MethodPost, "/public/service-requests/"+token+"/"+action, "", nil, nil)
}

type trackedRequest struct {
	Request struct {
		Status        string     `json:"status"`
		PreferredTime *time.Time `json:"preferred_time"`
	} `json:"request"`
	Bids []struct {
		ID     uint   `json:"id"`
		Status string `json:"status"`
	} `json:"bids"`
}

func track(t *testing.T, token string) trackedRequest {
	t.Helper()
	var out trackedRequest
	expectStatus(t, doJSON(t, http.MethodGet, "/public/service-requests/"+token, "", nil, &out), http.StatusOK, "track")
	return out
}

func setJobStatus(t *testing.T, p provider, jobID uint, status string) int {
	t.Helper()
	return doJSON(t, http.MethodPatch, fmt.Sprintf("/jobs/%d/status", jobID), p.token, map[string]interface{}{"status": status}, nil)
}

func outcome(t *testing.T, p provider, requestID uint) string {
	t.Helper()
	var out struct {
		Results []struct {
			RequestID    uint   `json:"request_id"`
			Outcome      string `json:"outcome"`
			Won          bool   `json:"won"`
			Seen         bool   `json:"seen"`
			CustomerName string `json:"customer_name"`
		} `json:"results"`
	}
	expectStatus(t, doJSON(t, http.MethodGet, "/leads/results", p.token, nil, &out), http.StatusOK, "results")
	for _, r := range out.Results {
		if r.RequestID != requestID {
			continue
		}
		if r.Won != (r.Outcome == "won") || (r.Outcome != "won" && (!r.Seen || r.CustomerName != "")) {
			t.Fatalf("inconsistent result: %+v", r)
		}
		return r.Outcome
	}
	return ""
}

func seesLead(t *testing.T, p provider, requestID uint) bool {
	t.Helper()
	var out struct {
		Leads []struct {
			Request struct {
				ID uint `json:"id"`
			} `json:"request"`
		} `json:"leads"`
	}
	expectStatus(t, doJSON(t, http.MethodGet, "/leads", p.token, nil, &out), http.StatusOK, "leads")
	for _, l := range out.Leads {
		if l.Request.ID == requestID {
			return true
		}
	}
	return false
}

func TestRetry_ServiceRequestPostedOnce(t *testing.T) {
	p := registerProvider(t, "Retry HVAC", 30.61, 34.80)
	phone, key := "+972500000601", "form-key-0123456789"
	post := func(phone, key string) (int, string) {
		var resp struct {
			AccessToken string `json:"access_token"`
		}
		status := doJSON(t, http.MethodPost, "/public/service-requests", "", map[string]interface{}{
			"service_type": "hvac", "customer_name": "Noa", "customer_phone": phone,
			"latitude": 30.61, "longitude": 34.80, "idempotency_key": key,
		}, &resp)
		return status, resp.AccessToken
	}

	tokens := make([]string, 6)
	got := atOnce(6, func(i int) int {
		status, token := post(phone, key)
		tokens[i] = token
		return status
	})
	if got[http.StatusCreated] != 6 {
		t.Fatalf("every copy should succeed: %v", got)
	}
	for _, token := range tokens {
		if token == "" || token != tokens[0] {
			t.Fatalf("copies got different requests: %v", tokens)
		}
	}
	if n := countSQL(t, `SELECT count(*) FROM service_requests WHERE customer_phone = $1`, phone); n != 1 {
		t.Fatalf("expected 1 request, got %d", n)
	}
	waitForMessage(t, p.phone, "whatsapp", "ליד חדש")
	if n := countSQL(t, `SELECT count(*) FROM service_request_notifications WHERE kind = 'tracking_link' AND recipient_phone = $1`, phone); n > 1 {
		t.Errorf("customer texted %d times", n)
	}

	// The answer contains the private link, so another phone can't fetch it with the same key.
	if status, token := post("+972500000602", key); status != http.StatusConflict || token != "" {
		t.Errorf("somebody else's key: got %d %q", status, token)
	}
	if status, _ := post("+972500000602", "short"); status != http.StatusBadRequest {
		t.Errorf("guessable key: expected 400, got %d", status)
	}
	// Without a key (older apps) nothing changes.
	a, tokenA := post(phone, "")
	b, tokenB := post(phone, "")
	if a != http.StatusCreated || b != http.StatusCreated || tokenA == tokenB {
		t.Errorf("without a key: %d %d, same request: %v", a, b, tokenA == tokenB)
	}
}

func TestRetry_JobsCreatedOnce(t *testing.T) {
	p := registerProvider(t, "Retry Office", 30.62, 34.90)
	other := registerProvider(t, "Retry Neighbour", 30.62, 34.90)
	call := func(p provider, key string) int {
		return doJSON(t, http.MethodPost, "/service_calls", p.token, map[string]interface{}{
			"customer":        map[string]interface{}{"name": "Tal", "phone": "+972500000611"},
			"job":             map[string]interface{}{"title": "Fix AC", "scheduled_date": "2027-01-05T10:00:00Z", "priority": "low", "status": "scheduled"},
			"idempotency_key": key,
		}, nil)
	}
	if got := atOnce(6, func(int) int { return call(p, "call-1") }); got[http.StatusCreated] != 6 {
		t.Fatalf("service call copies: %v", got)
	}
	if jobs, customers := countSQL(t, `SELECT count(*) FROM jobs WHERE organization_id = $1`, p.orgID), countCustomers(t, p.orgID, "+972500000611"); jobs != 1 || customers != 1 {
		t.Fatalf("service call copies made %d jobs and %d customers", jobs, customers)
	}

	customerID := countSQL(t, `SELECT id FROM customers WHERE organization_id = $1`, p.orgID)
	if got := atOnce(6, func(int) int {
		return doJSON(t, http.MethodPost, "/jobs", p.token, map[string]interface{}{
			"customer_id": customerID, "title": "Yearly check", "scheduled_at": "2027-01-06T10:00:00Z", "idempotency_key": "job-1",
		}, nil)
	}); got[http.StatusCreated] != 6 {
		t.Fatalf("job copies: %v", got)
	}
	if n := countSQL(t, `SELECT count(*) FROM jobs WHERE organization_id = $1`, p.orgID); n != 2 {
		t.Fatalf("expected 2 jobs in total, got %d", n)
	}

	// Keys belong to one business.
	expectStatus(t, call(other, "call-1"), http.StatusCreated, "same key, other business")
	if n := countSQL(t, `SELECT count(*) FROM jobs WHERE organization_id = $1`, other.orgID); n != 1 {
		t.Errorf("other business: expected its own job, got %d", n)
	}
}

func TestAward_SimultaneousClicks(t *testing.T) {
	a := registerProvider(t, "Clicks A", 30.63, 35.00)
	b := registerProvider(t, "Clicks B", 30.63, 35.00)
	job := postJob{name: "Ziv", phone: "+972500000621", address: "x", lat: 30.63, lng: 35.00}
	jobs := func() int {
		return countSQL(t, `SELECT count(*) FROM jobs WHERE organization_id IN ($1, $2)`, a.orgID, b.orgID)
	}

	id, token := postServiceRequest(t, job)
	bid := submitBid(t, a, id, 100, 10)
	if got := atOnce(8, func(int) int { return award(t, token, bid) }); got[http.StatusOK] != 8 || jobs() != 1 {
		t.Fatalf("one offer chosen 8 times: %v, %d jobs", got, jobs())
	}

	for i := 0; i < 5; i++ {
		id, token := postServiceRequest(t, job)
		bids := []uint{submitBid(t, a, id, 100, 10), submitBid(t, b, id, 120, 10)}
		before := jobs()
		got := atOnce(2, func(i int) int { return award(t, token, bids[i]) })
		if got[http.StatusOK] != 1 || got[http.StatusConflict] != 1 || jobs() != before+1 {
			t.Fatalf("two offers chosen at once: %v, %d new jobs", got, jobs()-before)
		}
	}
}

func TestCustomerCancelsRequest(t *testing.T) {
	p := registerProvider(t, "Cancel HVAC", 30.64, 35.10)
	id, token := postServiceRequest(t, postJob{name: "Gil", phone: "+972500000631", address: "x", lat: 30.64, lng: 35.10})
	bid := submitBid(t, p, id, 100, 10)

	for i := 0; i < 2; i++ {
		expectStatus(t, customerAction(t, token, "cancel"), http.StatusOK, "cancel")
	}
	if got := track(t, token); got.Request.Status != "cancelled" {
		t.Errorf("status = %q", got.Request.Status)
	}
	if seesLead(t, p, id) || outcome(t, p, id) != "customer_cancelled" {
		t.Errorf("provider: lead still open %v, outcome %q", seesLead(t, p, id), outcome(t, p, id))
	}
	expectStatus(t, award(t, token, bid), http.StatusConflict, "choose after cancelling")
	expectStatus(t, customerAction(t, token, "reopen"), http.StatusConflict, "reopen own cancellation")
	expectStatus(t, doJSON(t, http.MethodPut, fmt.Sprintf("/leads/%d/bid", id), p.token, map[string]interface{}{"price": 5}, nil),
		http.StatusConflict, "offer on a cancelled request")
	expectStatus(t, customerAction(t, "00000000-0000-0000-0000-000000000000", "cancel"), http.StatusNotFound, "unknown token")

	// Cancelling while choosing: exactly one of them happens.
	for i := 0; i < 5; i++ {
		id, token := postServiceRequest(t, postJob{name: "Gil", phone: "+972500000631", address: "x", lat: 30.64, lng: 35.10})
		bid := submitBid(t, p, id, 100, 10)
		got := atOnce(2, func(i int) int {
			if i == 0 {
				return award(t, token, bid)
			}
			return customerAction(t, token, "cancel")
		})
		if got[http.StatusOK] != 1 || got[http.StatusConflict] != 1 {
			t.Fatalf("cancel and choose at once: %v", got)
		}
	}
}

func TestProviderCancelsWonJob(t *testing.T) {
	winner := registerProvider(t, "Flaky HVAC", 30.65, 35.20)
	loser := registerProvider(t, "Patient HVAC", 30.65, 35.20)
	past := time.Now().Add(-time.Hour)
	phone := "+972500000641"
	id, token := postServiceRequest(t, postJob{name: "Shir", phone: phone, address: "x", lat: 30.65, lng: 35.20, preferredTime: &past})
	bid := submitBid(t, winner, id, 100, 10)
	submitBid(t, loser, id, 150, 10)
	expectStatus(t, award(t, token, bid), http.StatusOK, "award")
	jobID, _ := awardedJob(t, id)

	expectStatus(t, customerAction(t, token, "cancel"), http.StatusConflict, "customer cancels after choosing")
	expectStatus(t, customerAction(t, token, "reopen"), http.StatusConflict, "reopen while the provider is coming")

	expectStatus(t, setJobStatus(t, winner, jobID, "cancelled"), http.StatusOK, "business cancels")
	if got := track(t, token); got.Request.Status != "provider_cancelled" {
		t.Fatalf("customer sees %q", got.Request.Status)
	}
	if got := outcome(t, winner, id); got != "cancelled_by_us" {
		t.Errorf("winner's outcome = %q", got)
	}

	// Cancelled by mistake: the business can bring it back until the customer moves on.
	expectStatus(t, setJobStatus(t, winner, jobID, "scheduled"), http.StatusOK, "undo")
	if got := track(t, token); got.Request.Status != "awarded" {
		t.Errorf("after undo customer sees %q", got.Request.Status)
	}
	expectStatus(t, setJobStatus(t, winner, jobID, "cancelled"), http.StatusOK, "cancel again")

	if got := atOnce(4, func(int) int { return customerAction(t, token, "reopen") }); got[http.StatusOK] != 4 {
		t.Fatalf("reopen clicked 4 times: %v", got)
	}
	if got := track(t, token); got.Request.Status != "open" || len(got.Bids) != 0 || got.Request.PreferredTime != nil {
		t.Fatalf("after reopening: %+v", got)
	}
	expectStatus(t, setJobStatus(t, winner, jobID, "scheduled"), http.StatusConflict, "undo after the customer moved on")
	expectStatus(t, doJSON(t, http.MethodPut, fmt.Sprintf("/jobs/%d", jobID), winner.token, map[string]interface{}{"status": "scheduled"}, nil),
		http.StatusConflict, "undo through the edit form")
	expectStatus(t, setJobStatus(t, winner, jobID, "cancelled"), http.StatusOK, "still cancelled")
	expectStatus(t, setJobStatus(t, winner, 99999999, "cancelled"), http.StatusNotFound, "missing job")

	if seesLead(t, winner, id) || !seesLead(t, loser, id) {
		t.Errorf("open lead: canceller sees it %v, the other %v", seesLead(t, winner, id), seesLead(t, loser, id))
	}
	expectStatus(t, doJSON(t, http.MethodPut, fmt.Sprintf("/leads/%d/bid", id), winner.token, map[string]interface{}{"price": 5}, nil),
		http.StatusConflict, "canceller offers again")
	expectStatus(t, award(t, token, bid), http.StatusNotFound, "choosing the canceller's old offer")
	deadline := time.Now().Add(5 * time.Second)
	reopenedTo := func(org uint) int {
		return countSQL(t, `SELECT count(*) FROM service_request_notifications WHERE service_request_id = $1 AND kind = 'lead_reopened' AND organization_id = $2`, id, org)
	}
	for reopenedTo(loser.orgID) == 0 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if a, b := reopenedTo(loser.orgID), reopenedTo(winner.orgID); a != 1 || b != 0 {
		t.Errorf("reopened alerts: other provider %d, canceller %d", a, b)
	}

	expectStatus(t, award(t, token, submitBid(t, loser, id, 160, 10)), http.StatusOK, "choose the other provider")
	if newJob, j := awardedJob(t, id); newJob == jobID || j.orgID != loser.orgID || outcome(t, loser, id) != "won" {
		t.Errorf("second award: job %d of org %d", newJob, j.orgID)
	}
}

func TestProviderDeletesWonJob(t *testing.T) {
	p := registerProvider(t, "Deleting HVAC", 30.66, 35.30)
	won := func(phone string) (uint, string, uint, uint) {
		id, token := postServiceRequest(t, postJob{name: "Ido", phone: phone, address: "x", lat: 30.66, lng: 35.30})
		expectStatus(t, award(t, token, submitBid(t, p, id, 100, 10)), http.StatusOK, "award")
		jobID, j := awardedJob(t, id)
		return id, token, jobID, j.customerID
	}
	del := func(path string, id uint) {
		status := doJSON(t, http.MethodDelete, fmt.Sprintf("%s/%d", path, id), p.token, nil, nil)
		if status/100 != 2 {
			t.Fatalf("delete %s: %d", path, status)
		}
	}

	id, token, jobID, _ := won("+972500000651")
	del("/jobs", jobID)
	if got := track(t, token); got.Request.Status != "provider_cancelled" || outcome(t, p, id) != "cancelled_by_us" {
		t.Errorf("deleted job: customer sees %q", got.Request.Status)
	}
	expectStatus(t, customerAction(t, token, "reopen"), http.StatusOK, "reopen")
	if got := track(t, token); got.Request.Status != "open" {
		t.Errorf("after reopening: %q", got.Request.Status)
	}

	_, token, _, customerID := won("+972500000652")
	del("/customers", customerID)
	if got := track(t, token); got.Request.Status != "provider_cancelled" {
		t.Errorf("deleted customer: customer sees %q", got.Request.Status)
	}

	// Tidying up a finished job is not a cancellation.
	_, token, jobID, _ = won("+972500000653")
	if _, err := testDB.Exec(`UPDATE jobs SET status = 'completed' WHERE id = $1`, jobID); err != nil {
		t.Fatal(err)
	}
	del("/jobs", jobID)
	if got := track(t, token); got.Request.Status != "awarded" {
		t.Errorf("deleted finished job: customer sees %q", got.Request.Status)
	}
}

func TestReopenRacesWithUndo(t *testing.T) {
	p := registerProvider(t, "Racing HVAC", 30.67, 35.40)
	for i := 0; i < 8; i++ {
		id, token := postServiceRequest(t, postJob{name: "Lia", phone: "+972500000661", address: "x", lat: 30.67, lng: 35.40})
		expectStatus(t, award(t, token, submitBid(t, p, id, 100, 10)), http.StatusOK, "award")
		jobID, _ := awardedJob(t, id)
		expectStatus(t, setJobStatus(t, p, jobID, "cancelled"), http.StatusOK, "cancel")
		got := atOnce(2, func(i int) int {
			if i == 0 {
				return customerAction(t, token, "reopen")
			}
			return setJobStatus(t, p, jobID, "scheduled")
		})
		if got[http.StatusOK] != 1 || got[http.StatusConflict] != 1 {
			t.Fatalf("round %d: the job must not come back once the request is open: %v", i, got)
		}
	}
}

func TestPayment_CancelledJobIsRefused(t *testing.T) {
	p := registerProvider(t, "Unpaid HVAC", 30.68, 35.50)
	id, token := postServiceRequest(t, postJob{name: "Adi", phone: "+972500000671", address: "x", lat: 30.68, lng: 35.50})
	expectStatus(t, award(t, token, submitBid(t, p, id, 100, 10)), http.StatusOK, "award")
	jobID, _ := awardedJob(t, id)
	expectStatus(t, setJobStatus(t, p, jobID, "cancelled"), http.StatusOK, "cancel")
	expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/jobs/%d/payments", jobID), p.token, map[string]interface{}{"amount_agorot": 10000}, nil),
		http.StatusConflict, "charge a cancelled job")
}
