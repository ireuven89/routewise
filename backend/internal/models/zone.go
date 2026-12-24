package models

import (
	"time"
	_ "time/tzdata" // Asia/Jerusalem even on hosts without tzdata
)

// BusinessZone is where organizations' days and months start and end: date filters and
// monthly fee statements use Israel time.
var BusinessZone = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Jerusalem")
	if err != nil {
		return time.UTC
	}
	return loc
}()
