# Services chart lazy loading

The Services page eagerly imports the Resources chart panel and its Recharts dependencies even when the Services tab is active.
A targeted dynamic import would defer that panel until Resources is opened.
The attempted change was reverted because the focused ServicesPage test expects chart data synchronously after switching tabs and failed with the asynchronous import.
Update the interaction test to wait for the chart, then verify the deferred panel and production bundle before retrying.
