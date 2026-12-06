//go:build race

package main

import "github.com/misunders2d/agentnet/internal/sqlitedb/schematest"

// Under the race detector only, every new empty store in this test process (in-process
// Hubs' included) starts from sqlitedb's fresh image instead of running each schema
// step, as in internal/ui. The normal native runs on all three systems keep the real
// steps here, as internal/hub's own tests do (internal/hub/freshschema_test.go); a
// race result here is not schema proof.
func init() { schematest.Use() }
