package client

import "testing"

func TestGuestHistoryRetriesOneFailedScan(t *testing.T) {
	for _, test := range []struct {
		name    string
		recover bool
	}{
		{name: "temporary", recover: true},
		{name: "repeated"},
	} {
		t.Run(test.name, func(t *testing.T) {
			a := newWorld(t, "").alice
			ctx := tctx(t)
			exec := func(query string) {
				t.Helper()
				if _, err := a.store.db.Exec(query); err != nil {
					t.Fatal(err)
				}
			}
			// A real scope scan fails before any guest page. No stream or
			// other producer can schedule the retry on this fixture.
			exec("ALTER TABLE participation_events RENAME TO unavailable_participation_events")
			a.convWork.take()
			a.convWork.due(convHistory)
			a.convSyncByHand(ctx)
			w := &a.convWork.guestHistoryUpkeep
			if !w.guestFailed || w.guestLook.clean {
				t.Fatal("first scan failure did not leave the guest look unfinished")
			}
			if work := a.convWork.bits.Load(); work != convHistory {
				t.Fatalf("first failed scan scheduled work %b, want only history", work)
			}

			if test.recover {
				exec("ALTER TABLE unavailable_participation_events RENAME TO participation_events")
			}
			// Drive only the work requested by that scan, with no new event.
			a.convSyncByHand(ctx)
			if !w.guestLook.clean || w.guestFailed == test.recover {
				t.Fatalf("retry clean=%v failed=%v", w.guestLook.clean, w.guestFailed)
			}
			if work := a.convWork.bits.Load(); work != 0 {
				t.Fatalf("retry scheduled extra work %b", work)
			}
		})
	}
}
