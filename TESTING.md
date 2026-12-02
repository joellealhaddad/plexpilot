# PlexPilot — Testing Documentation

## 1. Automated Testing

PlexPilot uses Node.js's built-in test runner to verify application functionality, security, and rent increase calculations.

To run the tests:

```bash
npm test
```

### Latest Test Results

| Result | Count |
|---|---:|
| Total tests | 52 |
| Passed | 52 |
| Failed | 0 |
| Skipped | 0 |

The automated tests are located in:

- `test/api.test.js` — API functionality, authentication, authorization, validation, persistence, and security.
- `test/rules.test.js` — Rent calculations, notice deadlines, date handling, and customizable rate settings.

## 2. Manual Functional Testing

The following features were manually tested through the website.

| Feature | Test performed | Result |
|---|---|---|
| Authentication | Register and log into an account | Passed |
| Building management | Create a building | Passed |
| Unit management | Add rental units to a building | Passed |
| Lease management | Create a lease with tenant information and dates | Passed |
| Rent estimator | Calculate a rent increase and verify it with the server | Passed |
| Dashboard timeline | Display open, urgent, and upcoming notice statuses | Passed |
| Search | Search for a nonexistent tenant and display a no-results message | Passed |
| Form validation | Submit a building without a name | Passed |
| Notice generation | Generate a notice draft and open print preview | Passed |
| Lease renewal | Renew a lease and retain its history | Passed |
| Major work | Add a $12,000 kitchen renovation to a specific unit | Passed |
| Account isolation | Log into a separate account and verify that another user's building is not displayed | Passed |
| Rate settings | Add a custom renewal period and check the live preview | Passed |
| Reset settings | Restore the default rates and provisional estimate | Passed |

## 3. Calculation Test Examples

### Basic Rent Increase

- Current monthly rent: $1,000
- Base adjustment: 3.1%
- Expected estimated rent: $1,031
- Actual estimated rent: $1,031
- Result: Passed

### Major Work

- Renovation cost: $12,000
- Major work rate: 5%
- Renovation assigned to one unit only
- Expected additional monthly adjustment: $50
- Actual additional monthly adjustment: $50
- Result: Passed

### Custom Rate Settings

- Current monthly rent: $1,000
- Custom test rate: 2.8%
- Renewal date: July 1, 2027
- Expected estimated rent: $1,028
- Actual estimated rent: $1,028
- Result: Passed

The custom rate was fictional and used only for testing. Default settings were restored afterward.

## 4. Security Testing

The automated test suite verifies the following security protections:

- Passwords are hashed rather than stored in plain text.
- Unauthenticated users cannot access protected pages or API routes.
- Users cannot read, modify, or delete another user's records.
- Client-supplied ownership identifiers cannot override record ownership.
- Invalid input is rejected without crashing the application.
- Cross-site scripting payloads are stored as plain text.
- Cross-site request forgery attempts are rejected.
- Repeated unsuccessful login attempts are rate-limited.
- Deleted accounts cannot continue using old session cookies.

All automated security tests passed.

## 5. Error Handling and Edge Cases

The application was tested against several invalid or unusual situations, including:

- Missing required building names.
- Invalid registration information.
- Lease end dates occurring before start dates.
- Searches with no matching results.
- Leap years and month-end date calculations.
- Missing or overlapping rate periods.
- Invalid custom rate settings.
- Future renewal periods with unpublished TAL rates.

Future estimates without a corresponding rate period are marked as provisional.

## 6. Testing Limitations

Passing automated tests does not guarantee that the application is free of defects. Additional testing could include broader mobile and browser compatibility checks, accessibility testing, and production deployment testing.

PlexPilot provides rent estimates and notice drafts, not legal advice. Users must verify current TAL rates and official requirements before sending notices.

## 7. Conclusion

The latest automated test run completed successfully with 52 passing tests and zero failures. Manual testing also confirmed the main landlord workflow, including property management, lease tracking, rent estimation, notice generation, and customizable rate previews.