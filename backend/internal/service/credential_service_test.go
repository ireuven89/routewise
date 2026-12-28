package service

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/ireuven89/routewise/internal/models"
)

type fakeCredentialRepo struct {
	CredentialRepository
	workerOrg map[uint]uint
	rows      map[uint]*models.Credential
	createErr error
	approved  []uint
	rejected  map[uint]string
}

func (r *fakeCredentialRepo) WorkerInOrganization(_ context.Context, workerID, orgID uint) (bool, error) {
	return r.workerOrg[workerID] == orgID, nil
}
func (r *fakeCredentialRepo) Create(_ context.Context, c *models.Credential) error {
	c.Status = models.CredentialPending
	return r.createErr
}
func (r *fakeCredentialRepo) Get(_ context.Context, id, _ uint) (*models.Credential, error) {
	if c, ok := r.rows[id]; ok {
		return c, nil
	}
	return nil, errors.New("not found")
}
func (r *fakeCredentialRepo) Approve(_ context.Context, id uint, _ string) error {
	r.approved = append(r.approved, id)
	return nil
}
func (r *fakeCredentialRepo) Reject(_ context.Context, id uint, _, reason string) error {
	r.rejected[id] = reason
	return nil
}

type fakeDocuments struct {
	files  map[string]string // key -> content type
	putErr error
}

func (d *fakeDocuments) PutDocument(_ context.Context, key, contentType string, _ []byte) error {
	if d.putErr != nil {
		return d.putErr
	}
	d.files[key] = contentType
	return nil
}
func (d *fakeDocuments) DocumentURL(_ context.Context, key string, _ time.Duration) (string, error) {
	return "https://files.test/" + key, nil
}
func (d *fakeDocuments) DeleteFile(_ context.Context, key string) error {
	delete(d.files, key)
	return nil
}

func newTestCredentials() (*CredentialService, *fakeCredentialRepo, *fakeDocuments) {
	repo := &fakeCredentialRepo{workerOrg: map[uint]uint{7: 1, 8: 2}, rows: map[uint]*models.Credential{}, rejected: map[uint]string{}}
	docs := &fakeDocuments{files: map[string]string{}}
	svc := NewCredentialService(repo, docs)
	svc.now = func() time.Time { return time.Date(2027, 3, 10, 9, 0, 0, 0, time.UTC) }
	return svc, repo, docs
}

func electricianLicense() UploadCredentialInput {
	worker := uint(7)
	return UploadCredentialInput{
		OrganizationID: 1, WorkerID: &worker, Kind: models.CredentialLicense, Trade: "electrical",
		Number: " 12345 ", Grade: "qualified", ExpiresOn: "2028-01-01",
		FileName: "license.pdf", Content: []byte("%PDF-1.4 test"),
	}
}

func TestCredentialUpload(t *testing.T) {
	svc, _, docs := newTestCredentials()
	c, err := svc.Upload(context.Background(), electricianLicense())
	if err != nil {
		t.Fatal(err)
	}
	if c.Number != "12345" || c.State != models.CredentialStatePending || c.MimeType != "application/pdf" {
		t.Errorf("unexpected credential: %+v", c)
	}
	if !strings.HasPrefix(c.S3Key, "organizations/1/credentials/") || strings.Contains(c.S3Key, "license") {
		t.Errorf("key must be private and not carry the user's file name: %q", c.S3Key)
	}
	if docs.files[c.S3Key] != "application/pdf" {
		t.Errorf("file wasn't stored: %v", docs.files)
	}
}

func TestCredentialUploadValidation(t *testing.T) {
	other := uint(8)
	tests := []struct {
		name string
		edit func(*UploadCredentialInput)
		code string // empty: accepted
	}{
		{"unknown kind", func(in *UploadCredentialInput) { in.Kind = "passport" }, "kind"},
		{"no technician", func(in *UploadCredentialInput) { in.WorkerID = nil }, "worker"},
		{"another organization's technician", func(in *UploadCredentialInput) { in.WorkerID = &other }, "worker"},
		{"unknown trade", func(in *UploadCredentialInput) { in.Trade = "magic" }, "trade"},
		{"electrician without grade", func(in *UploadCredentialInput) { in.Grade = "" }, "grade"},
		{"licence without number", func(in *UploadCredentialInput) { in.Number = "  " }, "number"},
		{"number too long", func(in *UploadCredentialInput) { in.Number = strings.Repeat("1", 101) }, "number"},
		{"bad date", func(in *UploadCredentialInput) { in.ExpiresOn = "01/01/2028" }, "expires_on"},
		{"already expired", func(in *UploadCredentialInput) { in.ExpiresOn = "2027-03-09" }, "expired"},
		{"expires today", func(in *UploadCredentialInput) { in.ExpiresOn = "2027-03-10" }, ""},
		{"licence without expiry", func(in *UploadCredentialInput) { in.ExpiresOn = "" }, ""},
		{"diploma without number", func(in *UploadCredentialInput) { in.Kind, in.Trade, in.Number = "diploma", "hvac", "" }, ""},
		{"no file", func(in *UploadCredentialInput) { in.Content = nil }, "file"},
		{"file too big", func(in *UploadCredentialInput) { in.Content = make([]byte, MaxCredentialFileSize+1) }, "file_size"},
		{"html named pdf", func(in *UploadCredentialInput) { in.Content = []byte("<html><script>x</script>") }, "file_type"},
		{"insurance without expiry", func(in *UploadCredentialInput) { in.Kind, in.ExpiresOn = "insurance", "" }, "expires_on"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc, _, docs := newTestCredentials()
			in := electricianLicense()
			tt.edit(&in)
			_, err := svc.Upload(context.Background(), in)
			var invalid *CredentialValidationError
			switch {
			case tt.code == "":
				if err != nil {
					t.Fatalf("expected success, got %v", err)
				}
			case !errors.As(err, &invalid) || invalid.Code != tt.code:
				t.Fatalf("got %v, want code %q", err, tt.code)
			case len(docs.files) != 0:
				t.Error("a rejected upload must not be stored")
			}
		})
	}
}

func TestCredentialUploadInsuranceBelongsToOrganization(t *testing.T) {
	svc, _, _ := newTestCredentials()
	in := electricianLicense()
	in.Kind = models.CredentialInsurance
	c, err := svc.Upload(context.Background(), in)
	if err != nil {
		t.Fatal(err)
	}
	if c.WorkerID != nil || c.Trade != "" || c.Grade != "" {
		t.Errorf("insurance kept technician fields: %+v", c)
	}
}

func TestCredentialUploadFailures(t *testing.T) {
	t.Run("removes the file when saving fails", func(t *testing.T) {
		svc, repo, docs := newTestCredentials()
		repo.createErr = errors.New("db down")
		if _, err := svc.Upload(context.Background(), electricianLicense()); err == nil {
			t.Fatal("expected an error")
		}
		if len(docs.files) != 0 {
			t.Errorf("orphan file left: %v", docs.files)
		}
	})
	t.Run("no storage configured", func(t *testing.T) {
		svc := NewCredentialService(&fakeCredentialRepo{}, nil)
		if _, err := svc.Upload(context.Background(), electricianLicense()); !errors.Is(err, ErrCredentialStorage) {
			t.Fatalf("got %v", err)
		}
	})
}

func TestCredentialReview(t *testing.T) {
	svc, repo, _ := newTestCredentials()
	expired, valid := "2027-03-09", "2027-03-10"
	repo.rows[1] = &models.Credential{ID: 1, ExpiresOn: &valid}
	repo.rows[2] = &models.Credential{ID: 2, ExpiresOn: &expired}

	if err := svc.Approve(context.Background(), 1, "a@x"); err != nil {
		t.Fatal(err)
	}
	if err := svc.Approve(context.Background(), 2, "a@x"); err == nil {
		t.Error("approved an expired document")
	}
	if len(repo.approved) != 1 {
		t.Errorf("approved %v", repo.approved)
	}
	if err := svc.Reject(context.Background(), 1, "a@x", "  "); err == nil {
		t.Error("rejected without a reason")
	}
	if err := svc.Reject(context.Background(), 1, "a@x", " blurry "); err != nil || repo.rejected[1] != "blurry" {
		t.Errorf("err %v, reasons %v", err, repo.rejected)
	}
}

func TestCleanFileName(t *testing.T) {
	for in, want := range map[string]string{
		"../../etc/passwd":   "passwd",
		`C:\docs\רישיון.pdf`: "רישיון.pdf",
		"a\x00b.pdf":         "ab.pdf",
	} {
		if got := cleanFileName(in); got != want {
			t.Errorf("cleanFileName(%q) = %q, want %q", in, got, want)
		}
	}
}
