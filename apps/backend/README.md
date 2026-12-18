# Fog Mode backend (Phase 3, not started)

This folder will hold the TypeScript Lambda functions (createJourney,
dispatchMonitoringJobs, fetchTrainStatus, normalizeTrainUpdate, calculateRisk,
evaluateAlert, sendNotification, aiTravelAssistant and the read APIs).

Per the build plan, backend work starts only after the Phase 1 UI is reviewed
and approved. The risk, transfer and alert logic already lives in
`packages/shared` and is unit tested, so the Lambdas will import it rather than
re-implement it.
