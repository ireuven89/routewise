//go:build integration

package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"sync"
	"testing"
	"time"
)

// documents stands in for S3.
var documents = &memoryDocuments{files: map[string]bool{}}

type memoryDocuments struct {
	mu    sync.Mutex
	files map[string]bool
}

func (d *memoryDocuments) PutDocument(_ context.Context, key, _ string, _ []byte) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.files[key] = true
	return nil
}

func (d *memoryDocuments) DocumentURL(_ context.Context, key string, _ time.Duration) (string, error) {
	return "https://files.test/" + key, nil
}

func (d *memoryDocuments) DeleteFile(_ context.Context, key string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	delete(d.files, key)
	return nil
}

func (d *memoryDocuments) count() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return len(d.files)
}

func uploadCredential(t *testing.T, token string, fields map[string]string) (int, uint) {
	t.Helper()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	for k, v := range fields {
		w.WriteField(k, v)
	}
	part, _ := w.CreateFormFile("file", "doc.pdf")
	part.Write([]byte("%PDF-1.4 integration"))
	w.Close()

	req, _ := http.NewRequest(http.MethodPost, testServer.URL+"/api/v1/credentials", &body)
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out struct {
		ID uint `json:"id"`
	}
	json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out.ID
}

func setTrade(t *testing.T, p provider, trade string) {
	t.Helper()
	if _, err := testDB.Exec(`UPDATE organizations SET industry = $1, visit_fee = 100 WHERE id = $2`, trade, p.orgID); err != nil {
		t.Fatal(err)
	}
}

func addWorker(t *testing.T, p provider) uint {
	t.Helper()
	var id uint
	if err := testDB.QueryRow(`INSERT INTO workers (organization_id, name, phone, is_active, created_at, updated_at)
		VALUES ($1, 'Dana', $2, true, NOW(), NOW()) RETURNING id`, p.orgID, p.phone+"9").Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestCredentialBadge(t *testing.T) {
	const lat, lng = 29.55, 34.95 // away from the other tests' providers
	p := registerProvider(t, "Badge Electric", lat, lng)
	setTrade(t, p, "electrical")
	worker := addWorker(t, p)
	admin := platformAdmin(t)

	badge := func() string {
		t.Helper()
		var out struct {
			Providers []struct {
				ID    uint   `json:"id"`
				Badge string `json:"badge"`
			} `json:"providers"`
		}
		status := doJSON(t, http.MethodGet, fmt.Sprintf("/public/providers?lat=%v&lng=%v&service_type=electrical", lat, lng), "", nil, &out)
		expectStatus(t, status, http.StatusOK, "search")
		for _, o := range out.Providers {
			if o.ID == p.orgID {
				return o.Badge
			}
		}
		t.Fatal("provider not in search results")
		return ""
	}
	expectBadge := func(want, when string) {
		t.Helper()
		if got := badge(); got != want {
			t.Fatalf("%s: badge = %q, want %q", when, got, want)
		}
	}
	approve := func(id uint) int {
		return doJSON(t, http.MethodPost, fmt.Sprintf("/admin/credentials/%d/approve", id), admin, nil, nil)
	}
	doc := func(kind string) map[string]string {
		return map[string]string{"worker_id": fmt.Sprint(worker), "kind": kind, "trade": "electrical",
			"number": "123", "grade": "qualified", "expires_on": "2099-01-01"}
	}

	expectBadge("", "no documents")

	status, diploma := uploadCredential(t, p.token, doc("diploma"))
	expectStatus(t, status, http.StatusCreated, "upload diploma")
	expectStatus(t, approve(diploma), http.StatusOK, "approve diploma")
	expectBadge("", "a diploma doesn't make an electrician licensed")

	status, license := uploadCredential(t, p.token, doc("license"))
	expectStatus(t, status, http.StatusCreated, "upload licence")
	expectBadge("", "licence waiting for review")

	expectStatus(t, approve(license), http.StatusOK, "approve licence")
	expectBadge("licensed", "licence approved")
	expectStatus(t, approve(license), http.StatusConflict, "approve twice")

	// The same badge is on the organization's offer.
	var requestID uint
	if err := testDB.QueryRow(`INSERT INTO service_requests (access_token, service_type, customer_name, customer_phone, latitude, longitude, address, description)
		VALUES (md5(random()::text)::uuid, 'electrical', 'C', '0500000000', $1, $2, 'A', '') RETURNING id`, lat, lng).Scan(&requestID); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, doJSON(t, http.MethodPut, fmt.Sprintf("/leads/%d/bid", requestID), p.token, map[string]interface{}{"price": 200}, nil), http.StatusOK, "bid")
	var token string
	testDB.QueryRow(`SELECT access_token FROM service_requests WHERE id = $1`, requestID).Scan(&token)
	var tracked struct {
		Bids []struct {
			Badge string `json:"organization_badge"`
		} `json:"bids"`
	}
	doJSON(t, http.MethodGet, "/public/service-requests/"+token, "", nil, &tracked)
	if len(tracked.Bids) != 1 || tracked.Bids[0].Badge != "licensed" {
		t.Fatalf("offer badge: %+v", tracked.Bids)
	}

	exec := func(q string, args ...interface{}) {
		t.Helper()
		if _, err := testDB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`UPDATE workers SET is_active = false WHERE id = $1`, worker)
	expectBadge("", "technician inactive")
	exec(`UPDATE workers SET is_active = true WHERE id = $1`, worker)
	exec(`UPDATE credentials SET expires_on = '2020-01-01' WHERE id = $1`, license)
	expectBadge("", "licence expired")
	exec(`UPDATE credentials SET expires_on = NULL WHERE id = $1`, license)
	expectBadge("licensed", "licence without expiry")

	expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/admin/credentials/%d/reject", license), admin,
		map[string]string{"reason": "forged"}, nil), http.StatusOK, "take back approval")
	expectBadge("", "approval taken back")
}

func TestCredentialCertifiedBadgeForOtherTrades(t *testing.T) {
	const lat, lng = 29.95, 34.85
	p := registerProvider(t, "Badge Plumbing", lat, lng)
	setTrade(t, p, "plumbing")
	worker := addWorker(t, p)
	admin := platformAdmin(t)

	for _, tt := range []struct{ trade, want string }{{"hvac", ""}, {"plumbing", "certified"}} {
		status, id := uploadCredential(t, p.token, map[string]string{"worker_id": fmt.Sprint(worker), "kind": "diploma", "trade": tt.trade})
		expectStatus(t, status, http.StatusCreated, "upload")
		expectStatus(t, doJSON(t, http.MethodPost, fmt.Sprintf("/admin/credentials/%d/approve", id), admin, nil, nil), http.StatusOK, "approve")
		var out struct {
			Providers []struct {
				Badge string `json:"badge"`
			} `json:"providers"`
		}
		doJSON(t, http.MethodGet, fmt.Sprintf("/public/providers?lat=%v&lng=%v&service_type=plumbing", lat, lng), "", nil, &out)
		if len(out.Providers) != 1 || out.Providers[0].Badge != tt.want {
			t.Fatalf("after %s diploma: %+v, want %q", tt.trade, out.Providers, tt.want)
		}
	}
}

func TestCredentialAccess(t *testing.T) {
	owner := registerProvider(t, "Doc Owner", 30.6, 34.8)
	other := registerProvider(t, "Doc Other", 30.6, 34.8)
	admin := platformAdmin(t)
	worker := addWorker(t, owner)
	fields := map[string]string{"worker_id": fmt.Sprint(worker), "kind": "diploma", "trade": "hvac"}

	status, _ := uploadCredential(t, other.token, fields)
	expectStatus(t, status, http.StatusBadRequest, "upload for another organization's technician")

	before := documents.count()
	status, id := uploadCredential(t, owner.token, fields)
	expectStatus(t, status, http.StatusCreated, "upload")
	path := fmt.Sprintf("/credentials/%d", id)

	expectStatus(t, doJSON(t, http.MethodGet, path+"/file", other.token, nil, nil), http.StatusNotFound, "other org opens file")
	expectStatus(t, doJSON(t, http.MethodDelete, path, other.token, nil, nil), http.StatusNotFound, "other org deletes")
	expectStatus(t, doJSON(t, http.MethodGet, path+"/file", owner.token, nil, nil), http.StatusOK, "owner opens file")
	expectStatus(t, doJSON(t, http.MethodGet, "/admin"+path+"/file", admin, nil, nil), http.StatusOK, "admin opens file")
	expectStatus(t, doJSON(t, http.MethodPost, "/admin"+path+"/approve", owner.token, nil, nil), http.StatusForbidden, "owner approves")
	expectStatus(t, doJSON(t, http.MethodGet, "/admin/credentials", owner.token, nil, nil), http.StatusForbidden, "owner lists reviews")

	// Deleting the technician takes the stored document with it.
	expectStatus(t, doJSON(t, http.MethodDelete, fmt.Sprintf("/workers/%d", worker), owner.token, nil, nil), http.StatusOK, "delete technician")
	if got := documents.count(); got != before {
		t.Fatalf("stored files: %d, want %d", got, before)
	}
}
