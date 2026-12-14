Feature: Certification happy path (PoC)

  # Runs after environmentv2andApi (see playwright.config.ts): the FullSingleEnvironmentv2
  # environment, the ApiTest team and the synced ODS exist by then.
  # The ODS key and secret are created on the fly through the Admin API (ods-credentials.ts).

  Scenario: Vendor creates a certification run and executes the Schools scenario
    Given the user is logged with a valid user
    And the user click on Environment option
    And the user enter to environment using the team FullSingleEnvironmentv2 with team ApiTest
    And the vendor has ODS credentials for the data store
    When the user requests a new certification for FullSingleEnvironmentv2
    Then the Scenarios page lists at least one scenario
    When the user opens the Schools scenario
    Then its steps are listed
    When the user executes the steps of the scenario
    Then all steps report Successful
    When the user goes back to the scenarios
    Then the Schools scenario shows as Successful

  # Every scenario of the run is completed through eng/testing/sql/cert-complete-run-scenarios
  # (running them all through the UI would take too long), so Send to Review becomes enabled the
  # same way a fully executed run would. The workflow follows CERT_RUN_TRANSITIONS: Draft →
  # Ready for review → In review → Changes requested → Ready for review with new changes →
  # In review → Approved. Approved and Rejected are terminal, so reaching Rejected through the
  # UI would need a whole new run; instead the status is flipped directly in the database
  # (skipping the workflow rules) and the run page, which polls the run, must reflect it.
  Scenario: Vendor sends the run to review and a reviewer approves it after requesting changes
    Given the user is logged with a valid user
    And the user click on Environment option
    And the user enter to environment using the team FullSingleEnvironmentv2 with team ApiTest
    And the vendor has ODS credentials for the data store
    When the user requests a new certification for FullSingleEnvironmentv2
    And the user complete all the scenarios
    And the user sends the run to review
    Then the run status shows as Ready for review
    And the steps can no longer be executed
    When the reviewer opens the Certification Dashboard
    And the reviewer picks up the run
    And the reviewer requests changes on the run
    Then the run status shows as Changes requested
    And the steps can be executed again
    When the user sends the run to review
    Then the run status shows as Ready for review with new changes
    When the reviewer opens the Certification Dashboard
    And the reviewer picks up the run
    And the reviewer approves the run
    Then the run status shows as Approved
    And the steps can no longer be executed
    When the run status is changed to Rejected directly in the database
    Then the run status shows as Rejected

  # The run left open by the previous scenario is Rejected (terminal), so the first request starts
  # a fresh run. The second request would reopen the open run if the withdrawal had not closed it.
  Scenario: Vendor withdraws a run and starts a new one for the same data store
    Given the user is logged with a valid user
    And the user click on Environment option
    And the user enter to environment using the team FullSingleEnvironmentv2 with team ApiTest
    And the vendor has ODS credentials for the data store
    When the user requests a new certification for FullSingleEnvironmentv2
    And the user withdraws the run with reason "Catalog replaced by a newer release"
    Then the run status shows as Withdrawn
    And the steps can no longer be executed
    When the user requests a new certification for FullSingleEnvironmentv2
    Then it is a new run, not the withdrawn one
    And the Scenarios page lists at least one scenario
