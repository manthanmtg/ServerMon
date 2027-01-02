# Ports page initial error accessibility test

The initial Ports page error message has no alert role, so assistive technology
may not announce a failed initial load. Consider adding an alert to the error
message while keeping the retry button outside the live region.

An attempted focused test that rejected `fetch` rendered a previous successful
snapshot instead of the initial error state. Investigate shared snapshot cache
isolation in the test harness before adding regression coverage. The attempted
UI change was reverted because the focused verification failed.
