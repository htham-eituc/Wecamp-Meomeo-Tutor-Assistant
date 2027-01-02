# MeoDesk - Tutor Management System use cases

## Use case overview

| Priority | ID | Use case |
|---|---|---|
| P0 | UC01 | Register an account |
| P0 | UC02 | Sign in and open the assigned workspace |
| P0 | UC03 | Change password |
| P0 | UC04 | Reset a forgotten password |
| P0 | UC05 | Create and publish a class |
| P0 | UC06 | Enroll a student in a class |
| P0 | UC07 | Set up a class schedule |
| P0 | UC08 | Manage an existing lesson |
| P0 | UC09 | Record or correct attendance |
| P0 | UC10 | Calculate and record a tuition charge |
| P0 | UC11 | Record a tuition payment |
| P0 | UC12 | Track remaining prepaid sessions |
| P0 | UC13 | Find and inspect a management record |
| P0 | UC14 | Edit class or learner details |
| P0 | UC15 | Correct enrollment dates or end an enrollment |
| P0 | UC16 | Archive a class |
| P0 | UC17 | View a personal schedule |
| P0 | UC18 | Book an available private slot |
| P0 | UC19 | View personal attendance history |
| P0 | UC20 | View my tuition |
| P1 | UC21 | Send a message with an image |
| P1 | UC22 | Reply to a student in the original thread |
| P1 | UC23 | Prepare an AI-assisted reply |
| P2 | UC24 | View in-app notifications |

### Class types, tuition policies, and session tracking

| Class type | Schedule and capacity | Tuition policies and session tracking |
|---|---|---|
| Fixed Group Class | Recurring lessons, configured capacity or unlimited | Fixed monthly, per scheduled session, per attended session |
| Fixed Private Class | Recurring lessons, one active student | Fixed monthly, per scheduled session, per session, hourly, prepaid package. Existing eligible private enrollments also support legacy prepaid balances. |
| Flexible Private Class | Available slots, one student per slot | Per booked session, per session, hourly, prepaid package. Existing eligible private enrollments also support legacy prepaid balances. |
| Fixed Course | A set total of lessons, configured capacity or unlimited | Fixed course fee, per scheduled session |
| Workshop | One event, configured capacity or unlimited | One-time fee |

Students can open published class details directly or through a shared link and enroll when a place is available. Enrollment is immediate. Tutor-managed enrollment and invitations are also supported.

### Simple tuition rules

| Tuition policy | Class amount | System calculation |
|---|---|---|
| Fixed monthly | Monthly fee | One full fee per calendar month when the enrollment is active for any part of that month |
| Per scheduled session | Session rate | Each completed lesson during the enrollment period, including student absences |
| Per attended session | Session rate | Each completed lesson marked Present |
| Per session | Session rate | Each completed lesson marked Present or No-show; Absent is excused and not billed |
| Hourly | Hourly rate | Completed lesson's scheduled duration in minutes / 60 multiplied by hourly rate |
| Per booked session | Booking rate | Each completed private booking |
| Prepaid package | Default package price | One package bill per purchase. The tutor sets the session count and can override the price. Full payment grants the recorded credits. |
| Fixed course fee | Course fee per student | One fee for the course enrollment |
| One-time fee | Workshop fee per student | One fee for the workshop enrollment |

The system calculates tuition from the class policy, configured amount, enrollment, schedule, and attendance or booking records as applicable. Canceled lessons create no new session tuition. Monthly, course, and workshop fees are independent of attendance. Hourly and booked-session tuition applies to a delivered lesson even when its student is absent. For the per-session policy, the tutor decides per absence: Absent means excused (not billed), No-show means billable (the tutor had already prepared or traveled). Present is always billable. UC12 tracks prepaid credits and deductions by enrollment.

The tutor reviews the calculated tuition, may adjust the amount with a description, and saves the tuition record. Payment is recorded manually after it is received outside the app; the app does not collect payments or connect to a payment gateway. A paid package automatically adds credits. Eligible attendance consumes credits.

### Product defaults

- The tutor controls fixed lesson dates. Enrollment determines roster membership on each date.
- Class type determines the allowed schedule and tuition options. Type and policy changes are available before enrollment or lesson history exists.
- An unused Draft with no enrollments or lesson sessions can correct its tuition price effective today (Vietnam time). Existing bills are tied to enrollments.
- For session and hourly tuition, a price change takes effect the next Vietnam calendar day. When creating a lesson, use the price in force on the lesson date. Existing lesson participants keep their frozen rates, including lessons already scheduled for the future.
- For fixed monthly tuition, a price change starts on the first day of the next Vietnam calendar month. Earlier months use the price in force at their original billing anchor.
- For course and workshop fees, a price change starts the next Vietnam calendar day. Existing enrollments keep their frozen fee. New enrollments use the price in force on their enrollment start date.
- The class edit form shows the effective date and asks for confirmation before replacing a scheduled price. Replacing a scheduled price keeps its original effective date unless the class qualifies for immediate Draft correction.
- A make-up is available for Private classes only. It includes a tutor-confirmed choice of inclusion in the existing fee or an additional charge, stored on the lesson record.
- Booking leaves prepaid session balances unchanged. An attended lesson deducts one remaining session; the tutor updates the balance if a correction is needed. Prepaid tracking is available for both Fixed Private and Flexible Private classes.
- Notifications appear in the app with an unread count and links to the relevant records.

## UC01 — Register an account

- **ID:** UC01 · **Diagram ref:** Flow 01 · Register an account
- **Actor(s):** Guest
- **Description:** Create credentials for signing in, including when registration starts from a class invitation.
- **Preconditions:**
  1. The guest is signed out.
  2. The registration page is reachable.
- **Basic flow:**
  1. The guest opens registration from Sign in.
  2. The system displays email, display name, password and password confirmation.
  3. The guest enters the four values and submits the form.
  4. The system checks required fields, email format, password rules and matching passwords.
  5. The system checks whether the email is already registered.
  6. The system creates one account with the baseline Registered User role and stores a securely hashed password. Workspace privileges are assigned separately.
  7. The system confirms registration and returns the guest to Sign in, retaining any invitation for UC02.
- **Alternative flows:**
  - **3b. Cancel:** The system discards the form and returns the guest to the landing page. No account is created.
  - **4a. Invalid fields:** The system highlights missing values, malformed email or mismatched confirmation. Return to step 3.
  - **4b. Weak password:** The system displays the unmet password rule, creates no account and returns the guest to step 3.
  - **5a. Existing email:** The system shows “Email already registered” and offers both Sign in and Password recovery. Sign in opens UC02. Password recovery opens UC04. The guest can also correct the email at step 3. No duplicate account is created.
  - **6a. Save fails:** Show a retry message, retain non-secret fields and clear both password fields. Return to step 3.
- **Postconditions:**
  - *Success:* The new account can sign in. Registration alone grants no class access.
  - *Failure:* No new account or enrollment exists.
- **Special requirements:**
  - Store passwords only as secure hashes. Never log passwords or password confirmations.
  - Collect only email, display name, password and password confirmation at registration.
  - Registration response time target: ≤ 3 seconds from submission to visible confirmation under normal load.

### Developer self-tests

- **AC-01.01** — *Given* A new student email and valid registration details. *When* Submit once, then sign in with those credentials. *Then* One account exists for the submitted email. Sign-in succeeds and no enrolled class is visible yet.
- **AC-01.02** — *Given* A required registration field is empty. *When* Submit, correct the highlighted field, then resubmit. *Then* The first submission creates no account. The corrected submission creates one account.
- **AC-01.03** — *Given* An account already exists for the email. *When* Choose the existing-account path and sign in. *Then* The original account opens with its existing records. No second account is created.
- **AC-01.04** — *Given* An invitation is open and the two password fields differ. *When* Submit, then correct the confirmation and register. *Then* The first submission creates no account. After successful sign-in the same invitation is available for review.
- **AC-01.05** — *Given* All fields are valid except the password violates a configured rule. *When* Submit and then correct only the password and confirmation. *Then* The first attempt names the unmet rule. The second creates exactly one account.

- **AC-01.06** — *Given* valid registration details and a database failure during account creation. *When* the guest submits and the write fails. *Then* the system shows a retry message, no new account exists, non-secret values remain available and both password fields are empty.
- **AC-01.07** — *Given* a guest has entered registration details but has not submitted. *When* the guest cancels. *Then* The landing page opens, the draft is discarded and no new account or enrollment exists.
- **AC-01.08** — *Given* an agreed normal-load profile and a new valid email. *When* the guest submits a successful registration. *Then* measure elapsed time from submission to visible confirmation against the proposed ≤ 3-second target. Record the load profile and result.
- **AC-01.09** — *Given* a guest submits a registration form with an already registered email. *When* the guest selects Password recovery from the duplicate-email message. *Then* the password recovery page opens. No new account is created and the guest remains signed out.

## UC02 — Sign in and open the assigned workspace

- **ID:** UC02 · **Diagram ref:** Flow 01 · Sign in and open the assigned workspace
- **Actor(s):** Registered tutor or student
- **Description:** Open the assigned workspace or resume a pending invitation.
- **Preconditions:**
  1. A registered account has an assigned workspace.
  2. The user is signed out.
- **Basic flow:**
  1. The user opens Sign in directly or from a class invitation.
  2. The system displays the credential form and retains the originating invitation, if any.
  3. The user enters email and password and submits.
  4. The system verifies the credentials and establishes an authenticated session.
  5. The system reads the assigned workspace from the authenticated account and checks the entry context.
  6. For a direct tutor sign-in, the system opens the dashboard and displays that tutor’s lessons for today.
- **Alternative flows:**
  - **4a. Incorrect credentials:** Show a sign-in error and return to step 3 without opening a workspace.
  - **5a. Direct student sign-in:** Open the personal portal with linked records only. Finish here.
  - **5b. Student came from an invitation:** Resume that invitation in UC06. Acceptance still requires confirmation.
  - **5c. Account has no assigned workspace:** The system shows that workspace access is unavailable and exposes no tutor or student data. Once the assignment is corrected, the user can sign in again.
  - **3b. Password forgotten:** Select Forgot password and continue in UC04 without opening an authenticated session.
- **Postconditions:**
  - *Success:* The authenticated user reaches the appropriate destination.
  - *Failure:* No authenticated session is created for rejected credentials.
- **Special requirements:**
  - Use the role assigned to the authenticated account to select its workspace.
  - Reject access to tutor records when a student supplies a tutor role or class ID in a request.
  - After sign-in from an invitation, reopen that invitation without accepting it automatically.

### Developer self-tests

- **AC-02.01** — *Given* A tutor has a lesson today. *When* Sign in directly with valid tutor credentials. *Then* The tutor dashboard displays today's lesson.
- **AC-02.02** — *Given* A student has a linked class. *When* Sign in directly with valid student credentials. *Then* The student portal displays that class and personal records.
- **AC-02.03** — *Given* An account exists. *When* Submit a wrong password, then retry with the correct one. *Then* The first attempt shows an error and opens no workspace. The retry opens the assigned workspace.
- **AC-02.04** — *Given* A student came from an invitation. *When* Sign in from that invitation. *Then* The same invitation resumes at class review. Signing in alone does not accept it.
- **AC-02.05** — *Given* Credentials are valid but no workspace has been assigned. *When* Sign in directly. *Then* Neither dashboard nor personal records are disclosed.

## UC03 — Change password

- **ID:** UC03 · **Diagram ref:** Flow 01 · Account access extension after sign-in
- **Actor(s):** Signed-in tutor or student
- **Description:** Replace the current password from account settings.
- **Preconditions:**
  1. The user has a password-based account.
  2. The user has an active authenticated session.
- **Basic flow:**
  1. The user opens account settings and selects Change password.
  2. The system requests the current password, new password and confirmation.
  3. The user enters all three values and submits.
  4. The system verifies the session and current password for the signed-in account.
  5. The system validates the new password against the configured password rules and compares it with the confirmation.
  6. The system securely hashes and saves the new password, replacing the old credential.
  7. The system confirms the change. On the next password sign-in the user enters the new password.
- **Alternative flows:**
  - **3a. Cancel:** Discard the form and return to account settings.
  - **4a. Session expired:** Require sign-in before accepting a change.
  - **4b. Incorrect current password:** Show a verification error and allow the user to retry. A user who has forgotten their password can use UC04.
  - **5a. Invalid password or mismatched confirmation:** Identify the failed check and return to the form without changing the credential.
  - **6a. Save fails:** Show a retry message. Preserve the previously valid credential.
- **Postconditions:**
  - *Success:* The new password works on a fresh sign-in. The old one is rejected.
  - *Failure:* The existing credential remains valid after a canceled or rejected change.
- **Special requirements:**
  - Use the authenticated account as the change target.
  - Store only the secure password hash. Never log submitted passwords.
  - Changing credentials must preserve the account’s role, enrollments and records.

### Developer self-tests

- **AC-03.01** — *Given* An is signed in and knows her current password. *When* change it and try both passwords in fresh sessions. *Then* only the new password works and An retains the same linked class.
- **AC-03.02** — *Given* The current password is incorrect. *When* submit an otherwise valid replacement. *Then* the change is rejected and the original password still works.
- **AC-03.03** — *Given* The new password is weak or the two new values differ. *When* submit each invalid form. *Then* the failed check is identified and no replacement is saved.
- **AC-03.04** — *Given* The user opens the form and the session expires. *When* submit the completed form. *Then* sign-in is required and the saved password remains unchanged.

## UC04 — Reset a forgotten password

- **ID:** UC04 · **Diagram ref:** Flow 01 · Password recovery from Sign in or registration
- **Actor(s):** Signed-out account holder
- **Description:** Recover password-based access using the email address registered to the account.
- **Preconditions:**
  1. Password recovery is reachable from Sign in or the duplicate-email registration message.
  2. To complete recovery, the account holder can access the registered inbox.
- **Basic flow:**
  1. The guest selects Forgot password on Sign in or Password recovery in UC01.
  2. The system asks for the registered email. The guest enters an address and submits.
  3. For a valid address format, the system displays the same acknowledgment whether or not an account matches. For a matching account it sends a time-limited, single-use recovery link to the registered inbox.
  4. The account holder opens the link. The system verifies that it is valid, unexpired and unused before displaying the password form.
  5. The account holder enters a new password and confirmation. The system checks the configured password rules and that the two values match.
  6. The system saves the new password hash and consumes the link together.
  7. The system confirms the reset and opens Sign in. The user signs in with the new password.
- **Alternative flows:**
  - **2a. Invalid email format:** Highlight the email field and allow correction.
  - **3a. No matching account:** Keep the generic acknowledgment. Do not create an account or send a reset link.
  - **4a. Expired, invalid or used link:** Decline the reset and offer a new recovery request from step 2.
  - **5a. Weak password or mismatch:** Show the failed rule and allow correction while the link remains valid.
  - **6a. Save fails:** Report the failure. A failed write must neither replace the prior password nor consume a valid link.
- **Postconditions:**
  - *Success:* The account holder can use the new password, and the used link cannot authorize another reset.
  - *Failure:* No password is changed by requesting a link, abandoning the form or submitting an invalid link.
- **Special requirements:**
  - Bind each link to one account and enforce expiry and single use when the reset is committed.
  - Never expose passwords or usable recovery tokens in logs.
  - Keep the recovery request response independent of whether the email belongs to an account.

### Developer self-tests

- **AC-04.01** — *Given* A registered student has access to the registered inbox. *When* complete recovery and try the old and new passwords. *Then* only the new password works and the original linked enrollment is accessible.
- **AC-04.02** — *Given* One address is registered and one is unknown. *When* submit both requests. *Then* both receive the same on-screen acknowledgment and only the registered inbox receives a usable link.
- **AC-04.03** — *Given* A link is expired or was already used. *When* attempt to reset with each link. *Then* both attempts are rejected and the current password remains valid.
- **AC-04.04** — *Given* Two forms were opened from the same valid link. *When* submit different valid passwords concurrently. *Then* only one reset succeeds and only that replacement works.
- **AC-04.05** — *Given* The guest reached recovery through the duplicate-email message. *When* submit a weak replacement and then a valid matching one using the valid link. *Then* the first attempt changes nothing and the successful reset updates the existing account.

## UC05 - Create and publish a class

- **ID:** UC05
- **Diagram ref:** Flow 02
- **Actor(s):** Tutor
- **Preconditions:** The tutor is signed in.
- **Basic flow:**
  1. Open Classes and choose Create class.
  2. Enter the class name and select one of the five class types below.
  3. Set capacity where applicable, choose an allowed tuition policy, and enter its rate or fee details.
  4. Configure the schedule through UC07 now or save as Draft to finish later.
  5. Review and publish the class when its schedule or booking availability is ready.
  6. The system displays the published details for student enrollment through UC06.
- **Alternative flows:**
  - Missing required settings are highlighted.
  - Draft classes are available to their tutor for editing.
  - A failed save displays an error and allows retry.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - Each class has one tuition policy shared by its students.
  - Fixed Private permits one active student. Flexible Private permits multiple enrolled students with one student per slot.
  - Show the schedule, tuition terms, and capacity before enrollment.

### Developer self-tests

- **AC-05.01** - Create every class type and verify its allowed tuition choices.
- **AC-05.02** - Try publishing without required pricing or scheduling data and verify validation.
- **AC-05.03** - Open published details as a student and verify the enrollment action.

## UC06 - Enroll a student in a class

- **ID:** UC06
- **Diagram ref:** Flow 02
- **Actor(s):** Student or Tutor
- **Preconditions:** The actor is signed in and can view published class details or manage the class.
- **Basic flow:**
  1. The student opens published class details and reviews its tutor, schedule, tuition terms, and available space.
  2. Select Enroll.
  3. The system rechecks publication, capacity, and existing enrollment.
  4. Save one enrollment linked to the account, starting on the enrollment date.
  5. Show the class in the portal and include the student on eligible fixed-lesson rosters.
  6. Notify the tutor through UC24.
- **Alternative flows:**
  - Tutor enrollment - Search an existing learner or create a learner record, enter the start date, and save after duplicate and capacity checks.
  - Invitation - The tutor sends or resends an invitation for an existing enrolled learner. The recipient signs in, reviews the class and tutor, and accepts to link the original record.
  - An expired invitation requires a resend. An unexpected class or account-link conflict requires tutor correction.
  - A full, unpublished, archived, or completed class cannot accept new student enrollment.
  - An existing enrollment opens directly. Failed saves allow retry.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - One active enrollment per learner and class. Recheck the last place for concurrent submissions.
  - Fixed Private has one place. Courses and workshops use configured capacity. Past workshops cannot accept self-enrollment.
  - Use verified identity or an invitation to link records. Never merge learners by display name.
  - Tutor-managed learners can have attendance and tuition records before portal linkage.
  - Flexible Private enrollment grants booking access. It reserves no slot.
  - Notify a linked student when the tutor adds the enrollment. An unlinked learner can receive a shared invitation link.

### Developer self-tests

- **AC-06.01** - Self-enroll and verify the portal, roster eligibility, and tutor notification.
- **AC-06.02** - Confirm the last Fixed Private place concurrently and verify one success.
- **AC-06.03** - Accept an invitation and verify the original enrollment and history are retained.
- **AC-06.04** - Enroll in Flexible Private and verify no booking is created.

## UC07 - Set up a class schedule

- **ID:** UC07
- **Diagram ref:** Flow 04
- **Actor(s):** Tutor
- **Preconditions:** The tutor manages the saved class.
- **Basic flow:**
  1. Open the class schedule.
  2. For Fixed Group or Fixed Private, enter weekdays, times, duration, start date, and an end date or occurrence count.
  3. For Fixed Course, enter the total session count and lesson dates or recurring pattern.
  4. For Workshop, enter one date, start time, and duration.
  5. For Flexible Private, enter available slot dates, times, and durations.
  6. Preview the lessons or slots and check tutor conflicts.
  7. Confirm. Fixed lessons use enrollment dates for their rosters. Private slots become bookable through UC18.
- **Alternative flows:**
  - A single extra fixed lesson can be entered by date and time.
  - Conflicting or invalid intervals require correction before saving.
  - Leaving the preview discards the proposed schedule.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - A course generates exactly its configured session count. A workshop has one event.
  - Each Flexible Private slot has capacity one.
  - Publishing availability creates no student booking.
  - Notify enrolled students of new fixed lessons through UC24. Group a recurring series into one update per recipient.

### Developer self-tests

- **AC-07.01** - Verify fixed roster eligibility by enrollment date.
- **AC-07.02** - Create a 12-session course and verify 12 lessons.
- **AC-07.03** - Create a workshop and verify one event.
- **AC-07.04** - Publish a private slot and verify one place and no booking.
- **AC-07.05** - Verify tutor overlaps are rejected.

## UC08 - Manage an existing lesson

- **ID:** UC08
- **Diagram ref:** Flow 04
- **Actor(s):** Tutor
- **Preconditions:** The tutor manages the lesson.
- **Basic flow:**
  1. Open a lesson and choose Reschedule, Cancel, or Schedule make-up.
  2. For rescheduling, choose the affected occurrences and new times.
  3. For a make-up, select the student's absence and enter a new time linked to that student and original lesson.
  4. Review the change and check conflicts for new or moved times.
  5. Confirm and update the calendars while retaining history.
  6. Notify affected students through UC24.
- **Alternative flows:**
  - Cancel marks the selected occurrences Canceled.
  - Conflicts return the tutor to time selection.
  - Leaving before confirmation discards the change.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - Make-up is available for Private classes only (Fixed Private and Flexible Private). Group classes do not offer make-up.
  - A make-up contains only the selected student.
  - Canceled lessons create no new tuition record or session deduction.
  - The tutor confirms whether a make-up is included or charged separately. The choice is stored on the make-up lesson record. Included make-ups are excluded from tuition calculation and consume no additional prepaid session. Additional-charge make-ups follow normal tuition and prepaid rules.
  - The tutor can correct a tuition record in UC10 if a schedule change affects the recorded amount.

### Developer self-tests

- **AC-08.01** - Reschedule one occurrence and verify the other dates.
- **AC-08.02** - Cancel and verify no new session charge.
- **AC-08.03** - Create a make-up linked to one student and original absence.
- **AC-08.04** - Verify only affected accounts receive notifications.

## UC09 - Record or correct attendance

- **ID:** UC09
- **Diagram ref:** Flow 05
- **Actor(s):** Tutor
- **Preconditions:** The tutor manages the lesson and its eligible roster.
- **Basic flow:**
  1. Open the lesson roster.
  2. Mark Present, Absent, or No-show. Unmarked entries remain Pending.
  3. Save attendance and confirm whether the lesson was delivered.
  4. The system updates attendance history and applies UC12's prepaid session deduction for a Present lesson when applicable.
  5. To correct attendance, reopen an entry, change its status, and save.
- **Alternative flows:**
  - Invalid input is highlighted.
  - Attendance changes are reflected in a new or revised UC10 calculation. The tutor can review and save the corrected amount.
  - Failed saves display an error.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - Fixed rosters use enrollment dates. Private rosters use confirmed bookings.
  - Delivered lessons have Completed status. Canceled lessons remain Canceled.
  - Repeated saves do not create duplicate attendance or session deductions.
  - Attendance corrections update the inputs used by UC10 and reverse or apply UC12's prepaid session deduction for that lesson. The tutor reviews any resulting tuition change before saving it.

### Developer self-tests

- **AC-09.01** - Save Present twice and verify attendance and any session deduction are recorded once.
- **AC-09.02** - Correct Present to Absent and verify the tutor can correct the related tuition record or restore the deducted session.
- **AC-09.03** - Verify only eligible learners appear.

## UC10 - Calculate and record a tuition charge

- **ID:** UC10
- **Diagram ref:** Flow 06
- **Actor(s):** Tutor
- **Preconditions:** The tutor manages the class, and the class has a tuition policy and amount configured. To generate charges for all students, the class has enrolled students in the selected period.
- **Basic flow:**
  1. Select a class and choose one student or all students in the class. Choose the month or lesson period; for a course or workshop, choose the enrollment or all eligible enrollments.
  2. The system calculates tuition for the selected student or each eligible student using the class's configured policy and amount, and shows the itemized basis.
  3. Review each calculation. Optionally adjust an individual amount and enter a description explaining the adjustment.
  4. Confirm. Where the policy requires attendance, the system checks it again before issuing the reviewed tuition records with Unpaid status.
  5. Notify each affected student with a linked account through UC24.
- **Alternative flows:**
  - For PREPAID_PACKAGE, select one enrollment and enter the session count. The amount defaults to the applicable package price. Review or override it and issue without a month, lesson range or attendance check.
  - Missing class policy, amount, or required period is highlighted and cannot be calculated.
  - If no student has an eligible charge in the selected period, show an empty result and save nothing.
  - An adjustment without a description cannot be saved.
  - If a selected student has Pending attendance for a past, non-canceled lesson within the billing scope, show an error and a link to Attendance (UC09). Issue no bills for this request. The tutor records the missing attendance, then previews charges again.
  - The tutor can review and correct an unpaid record for an individual student.
  - A failed save permits retry without creating duplicate records for any student.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - Calculate monetary tuition from the configured class policy and amount; prepaid session balances are managed separately in UC12.
  - Apply the attendance check to every tuition policy except PREPAID_PACKAGE. Check only the selected student or enrollment in the selected class. When the tutor selects all students, check all enrollments in that class within the billing scope. Use the selected month or date range, or the applicable enrollment dates for course and workshop fees. Future and canceled lessons do not block issuance. The check does not change the amount of a fixed fee.
  - Keep any tutor adjustment and its description with the tuition record.
  - Class-wide generation creates a separate tuition record for each eligible enrolled student, using that student's lessons, attendance, bookings, and enrollment as applicable.
  - A retry must not issue a duplicate bill. A prepaid enrollment can have only one unpaid package bill. After payment or voiding, a fresh preview can issue a new package bill.
  - Saving a tuition record does not collect or transfer money.
  - Keep the calculation, adjustment description, class, period, and payment status visible to the tutor and linked student.

### Developer self-tests

- **AC-10.01** - Verify the system calculates tuition using the configured class policy, amount, and eligible lesson or enrollment records.
- **AC-10.02** - Adjust the calculated amount with a description and verify both are saved and shown.
- **AC-10.03** - Retry a save and verify no duplicate tuition record is created and no payment is initiated.
- **AC-10.04** - Generate tuition for all eligible students in a class and verify each receives a separate correctly calculated record; linked students receive notifications.
- **AC-10.05** - Generate class-wide tuition when some students have no eligible charge and verify only eligible students receive records.
- **AC-10.06** - Verify Pending attendance blocks a bill for the affected student and blocks a batch that includes that student. Verify it does not block billing an unaffected student individually or billing an unrelated class or period.

## UC11 - Record a tuition payment

- **ID:** UC11
- **Diagram ref:** Flow 06
- **Actor(s):** Tutor
- **Preconditions:** The tutor manages an Unpaid tuition record and has received its full payment outside the app.
- **Basic flow:**
  1. Open the tuition record and choose Record payment.
  2. Enter the date the full payment was received and confirm the amount matches the tuition record.
  3. Save the payment date and mark the tuition record Paid.
  4. Notify the student through UC24.
- **Alternative flows:**
  - A failed save leaves the tuition record unchanged.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - The tutor records payments received outside the app; no payment is initiated or processed.
  - Use Unpaid and Paid states; this use case records full payment only.
  - Repeated confirmation must not duplicate a payment record.

### Developer self-tests

- **AC-11.01** - Record an offline payment and verify the tutor and student see the recorded amount, date, and status.
- **AC-11.02** - Verify recording a payment does not invoke a payment gateway.

## UC12 - Track remaining prepaid sessions

- **ID:** UC12
- **Diagram ref:** Flow 06
- **Actor(s):** Tutor
- **Preconditions:** The student has an enrollment in a class with the PREPAID_PACKAGE policy, or a private class with an existing eligible prepaid balance.
- **Basic flow:**
  1. Open the student's prepaid session balance.
  2. Review the recorded starting balance and session history.
  3. When an eligible lesson is completed with Present attendance, deduct one session for each enrolled student with credits available.
  4. Show sessions used and remaining.
- **Alternative flows:**
  - For a class using PREPAID_PACKAGE, the tutor selects one enrollment and enters the session count. The system previews the applicable package price, which the tutor can override. The tutor can issue the bill before any lessons exist and without checking attendance. When the tutor records full offline payment, the system credits the sessions in the same transaction.
  - The tutor can set an opening balance or manually adjust sessions. These entries do not record money received.
  - Canceled, Absent, and No-show lessons consume no prepaid session.
  - Attendance correction reverses or applies the same lesson's deduction. The tutor can manually correct the starting balance when needed.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - Booking leaves the session balance unchanged.
  - One prepaid session covers one class lesson.
  - Repeated saves deduct once; the tutor can manually correct the balance when necessary.
  - A purchase applies to one enrollment. The credit balance available at the time of an eligible attendance save determines coverage. Lessons with an active bill item cannot consume a prepaid session.
  - Each confirmed package payment adds its sessions once and appears once in Payment History. When credits run out, the tutor issues a renewal bill. The package policy has no per-lesson charges.

### Developer self-tests

- **AC-12.01** - Record ten remaining sessions and complete two Present lessons. Verify eight remain.
- **AC-12.02** - Repeat an attendance save and verify one deduction.
- **AC-12.03** - Cancel a booking and verify the session balance stays unchanged.
- **AC-12.04** - Issue a package of twelve sessions for an enrollment with two credits. Verify two credits while unpaid, fourteen after recording full payment, and one receipt even if the payment is retried.

## UC13 — Find and inspect a management record

- **ID:** UC13 · **Diagram ref:** Flow 07 · Find and inspect a management record
- **Actor(s):** Tutor
- **Description:** Locate a class, student, lesson or payment before reviewing or changing it.
- **Preconditions:**
  1. The tutor is signed in.
  2. The tutor can open a dashboard metric or record list.
- **Basic flow:**
  1. The tutor opens a dashboard metric or a management record list.
  2. The tutor selects the record type, enters the keyword or date filters and runs the search.
  3. The system applies the criteria within the tutor’s managed records and shows identifying details for each result.
  4. The tutor checks the details and opens the intended record.
  5. The system displays the selected record and its applicable actions. The tutor can finish after inspection.
  6. If the tutor selects an action, the system carries the selected record identity into that workflow.
- **Alternative flows:**
  - **3a. No matches:** Adjust the search criteria and return to step 2.
  - **4a. Selected record is no longer accessible:** The system gives no record details and returns the tutor to the filtered list to select another result.
  - **5a. Class or student action:** Edit class or learner details (UC14), correct dates or end enrollment (UC15), or archive the class (UC16).
  - **5b. Lesson or payment detail:** Follow Flow 04, 05 or 06 carrying the selected record.
- **Postconditions:**
  - *Success:* The intended record or its relevant detail view is open.
  - *Failure:* No record is changed by searching or inspecting it.
- **Special requirements:**
  - Return only records the signed-in tutor manages.
  - Open the selected record by ID, including when multiple results have the same display name.
  - Searching or opening a result must leave its saved values unchanged.

### Developer self-tests

- **AC-13.01** — *Given* A query has no matching results. *When* Change the term or filters and search again. *Then* The revised result list reflects the new search and a matching record can be opened.
- **AC-13.02** — *Given* Two students have similar names. *When* Open the intended result and choose View only. *Then* The opened record matches the selected student. Its saved data are unchanged.
- **AC-13.03** — *Given* A payment appears in filtered results. *When* Open its details. *Then* The detail view identifies the same receipt and student as the selected result.
- **AC-13.04** — *Given* A search result is opened after the tutor loses access. *When* Open its former result or direct record link. *Then* The record is not disclosed and no edit is applied.

## UC14 — Edit class or learner details

- **ID:** UC14 · **Diagram ref:** Flow 07 · Edit class or learner details
- **Actor(s):** Tutor
- **Description:** Update descriptive fields on the selected class or learner while retaining linked records.
- **Preconditions:**
  1. The tutor manages the record.
  2. The tutor has selected a class or learner in UC13.
- **Basic flow:**
  1. The tutor opens Edit details for the selected class.
  2. The system shows the saved class details. The tutor enters a revised descriptive value such as the class name.
  3. The tutor reviews and submits the change.
  4. The system validates the required fields and verifies that this tutor manages this class.
  5. The system saves the edited fields on the existing class and refreshes the record.
  6. The tutor reopens the class and verifies the displayed value and its existing enrollments.
- **Alternative flows:**
  - **2a. Enrollment period change:** Open UC15 for the selected student and class.
  - **3a. Cancel:** Discard unsaved edits and return to record details.
  - **4a. Invalid required field:** Show the field error and return to step 2.
  - **5a. Class update fails:** The system reports the failed save. The tutor reloads the current class, checks the saved name and retries from step 2.
  - **1a. Learner selected:** Verify the learner’s identity, open Edit details and change the descriptive field, such as display name. Submit at step 3. Validate ownership and required fields against the learner ID, save on that learner, and reopen it to check its linked history.
  - **4b. Learner name blank:** Highlight the field and return to the learner form.
  - **5b. Learner save fails:** Report the failure and reload the saved learner before retrying.
- **Postconditions:**
  - *Success:* Only the selected record’s intended details are updated.
  - *Failure:* Discarded or invalid input leaves the saved record intact.
- **Special requirements:**
  - Save descriptive edits against the existing class ID.
  - Changing the class name must preserve its scheduling mode, tuition policy and enrollments.
  - Reject a blank class name and keep the previously saved name.
  - A learner edit must preserve their login, enrollments, attendance and payment records. Never select a learner for update by name alone.

### Developer self-tests

- **AC-14.01** — *Given* Two classes share a display name. *When* Rename only the selected class. *Then* The second class retains its name and enrollments.
- **AC-14.02** — *Given* An existing class has students enrolled. *When* Edit its display name and reopen it. *Then* The new name is visible and the same students remain enrolled.
- **AC-14.03** — *Given* The tutor has only inspected a record. *When* Finish via View only in UC13. *Then* The inspected record retains its previous values.
- **AC-14.04** — *Given* A class name change fails during persistence. *When* Reopen the class after the error. *Then* The prior name and enrollments remain intact.
- **AC-14.05** — *Given* Two students are named Mai and only one belongs to Algebra A. *When* Rename the Algebra A learner, save and inspect both records. *Then* Only the selected learner’s name changes. Each learner retains their own attendance and payments.
- **AC-14.06** — *Given* A student has a linked account and a receipt. *When* Correct their display name and reopen the record. *Then* The same account link and receipt remain associated with the learner.
- **AC-14.07** — *Given* A learner with a linked account has an unsuccessful display-name save. *When* Reopen the learner and their linked history. *Then* The saved name, account link and attendance are unchanged.

## UC15 — Correct enrollment dates or end an enrollment

- **ID:** UC15 · **Diagram ref:** Flow 07 · Update enrollment dates or end enrollment
- **Actor(s):** Tutor
- **Description:** Correct an existing enrollment period or end membership in one class while preserving prior history.
- **Preconditions:**
  1. The selected student has an existing enrollment in the tutor’s class.
  2. The corrected dates or intended effective end date are known.
- **Basic flow:**
  1. The tutor selects the enrollment and verifies the student and class.
  2. The tutor chooses End enrollment and enters the effective end date.
  3. The system displays the effective period. The tutor reviews it and confirms.
  4. The system validates the date order and saves the end date on this enrollment.
  5. The system excludes the student from subsequent fixed-lesson rosters and preserves earlier attendance and financial history.
  6. The tutor verifies a date after the end and checks the same learner’s earlier records.
- **Alternative flows:**
  - **2a. Tutor only wants to correct dates:** Review the stored period, enter the corrected start or end date and submit. Require a start date and reject an end before the start. Update only the selected enrollment and recalculate eligibility on affected dates. Verify the roster immediately before and after the changed boundary.
  - **3a. Tutor cancels:** Leave the enrollment active.
  - **4a. End precedes start:** Flag the dates and return to step 2.
  - **4b. Duplicate end request:** The system returns the saved effective end date if the same change already succeeded. The tutor can finish after reviewing it.
  - **5a. Future flexible bookings exist after the end date:** Show the affected bookings for confirmation, cancel them when the enrollment ends, and notify the student through UC24. Retain historical records.
  - **4c. A date correction affects recorded attendance or issued tuition:** Explain the affected records and ask the tutor to use a date that preserves that history.
- **Postconditions:**
  - *Success:* For a date correction, the saved period determines roster eligibility. For an ended enrollment, future attendance lists exclude the student after the effective end. Earlier history remains accessible to the tutor.
  - *Failure:* A rejected change leaves the existing enrollment effective.
- **Special requirements:**
  - Exclude the student from fixed-lesson rosters dated after the enrollment end date.
  - Retain attendance and payments recorded before the enrollment ended.
  - Ending one class enrollment must preserve the student’s other enrollments.

### Developer self-tests

- **AC-15.01** — *Given* An attended on 10 May and ends Algebra enrollment on 20 May. *When* Open the 21 May fixed roster and the 10 May record. *Then* An is excluded on 21 May. The earlier attendance and receipt remain accessible.
- **AC-15.02** — *Given* An belongs to Algebra and English. *When* End Algebra only and inspect the English enrollment. *Then* English retains its original dates and roster eligibility.
- **AC-15.03** — *Given* An enrollment already ends on 20 May. *When* Retry the identical end request. *Then* There is one enrollment period and earlier attendance is still accessible.
- **AC-15.04** — *Given* An is enrolled from 12 May and has no earlier saved attendance. *When* Change the start date to 10 May. *Then* An appears on the 10 May roster and is excluded from the 9 May roster.
- **AC-15.05** — *Given* An attended on 10 May and made a payment before leaving the class. *When* Correct the recorded end date to 20 May and inspect the 21 May roster and earlier history. *Then* An is excluded on 21 May. The 10 May attendance and earlier receipt remain accessible.
- **AC-15.06** — *Given* An is also enrolled in another class. *When* Correct only her Algebra A start date. *Then* The other enrollment retains its dates and future roster membership.
- **AC-15.07** — *Given* An existing enrollment has a saved start date. *When* Clear it and submit. *Then* The field is flagged and reopening the record shows its previous date.

## UC16 — Archive a class

- **ID:** UC16 · **Diagram ref:** Flow 07 · Archive a class
- **Actor(s):** Tutor
- **Description:** Retire the selected class while retaining its historical records.
- **Preconditions:**
  1. The tutor manages an active class.
  2. Its class record is open.
- **Basic flow:**
  1. The tutor opens a managed class and chooses Archive class.
  2. The system displays the selected class identity and asks the tutor to confirm.
  3. The tutor verifies the intended class and confirms archiving.
  4. The system changes that class’s status to Archived and retains its associated historical records.
  5. The tutor reopens the class and checks its status and prior lessons, attendance and financial history.
  6. Other classes remain accessible under their own saved statuses.
- **Alternative flows:**
  - **3a. Go back:** Return to the active class without changing its status.
  - **4a. Archive fails:** Show the failure, reload the current class status and allow retry.
  - **4b. Class already archived:** The system returns the existing archived record and its history. The tutor can finish without another status change.
- **Postconditions:**
  - *Success:* The selected class is archived and its history remains accessible to the tutor.
  - *Failure:* The class retains its prior status if the change fails.
- **Special requirements:**
  - Archive only the class confirmed by the tutor.
  - Keep historical attendance, tuition records, payment records, and session balance history accessible to the tutor after archiving.
  - Hide archived classes from new enrollment and booking. Include cancellation of future lessons and bookings in the archive confirmation and notify affected students through UC24.
  - Retrying an archive request must leave one archived class record.

### Developer self-tests

- **AC-16.01** — *Given* An active class has recorded attendance and receipts. *When* Confirm Archive class and reopen its history. *Then* The class is marked archived and the existing history is accessible.
- **AC-16.02** — *Given* The archive confirmation is open. *When* Choose Go back. *Then* The same class record opens and remains active.
- **AC-16.03** — *Given* Two active classes exist. *When* Archive only Algebra A. *Then* The other class stays active.
- **AC-16.04** — *Given* The first archive succeeds but confirmation is lost. *When* Retry and inspect prior receipts. *Then* The class is archived once and the receipts remain available.

## UC17 — View a personal schedule

- **ID:** UC17 · **Diagram ref:** Flow 08 · View a personal schedule
- **Actor(s):** Student
- **Description:** Find the latest time and status of a fixed lesson or a confirmed flexible booking.
- **Preconditions:**
  1. The student is signed in.
  2. The student portal is reachable.
- **Basic flow:**
  1. The student opens the portal. The system retrieves enrollments linked to the signed-in account.
  2. The student selects a class and opens Schedule.
  3. The system verifies the link and reads the class scheduling mode.
  4. For a fixed class, the student selects a date. The system displays the student’s eligible lesson time and current status.
  5. The student finishes or returns to class selection to inspect another item.
  6. The system retains the scope of the selected student account when loading the next view.
- **Alternative flows:**
  - **1a. No linked enrollment:** Open published class details and enroll through UC06, or accept a tutor invitation, then reopen the portal.
  - **3a. Enrollment is not linked to this account:** The system withholds the schedule and returns the student to their available linked classes.
  - **4a. Flexible class:** Review the time and status of a confirmed booking, or follow UC18 to select an available slot.
  - **4b. No personal lesson on this date:** Show the empty schedule and allow another date.
- **Postconditions:**
  - *Success:* The student sees the latest saved personal schedule or reaches slot booking.
  - *Failure:* No lesson, booking or attendance entry is changed by viewing.
- **Special requirements:**
  - Show personal lessons only for classes linked to the signed-in student.
  - Display the latest saved lesson time and cancellation status.
  - Keep other students’ bookings private.

### Developer self-tests

- **AC-17.01** — *Given* A linked class lesson was moved from 18:00 to 19:00. *When* Open that class and date in the portal. *Then* The lesson appears once at 19:00.
- **AC-17.02** — *Given* The tutor has canceled a lesson. *When* Open that date in the portal. *Then* The lesson is shown as canceled.
- **AC-17.03** — *Given* A signed-in student has no linked enrollment. *When* Open the portal and complete the invitation flow for Class A. *Then* The portal offers class enrollment or invitation acceptance. After linking, Class A is available.
- **AC-17.04** — *Given* An knows the identifier of Mai’s separate class. *When* Open that schedule while signed in as An. *Then* Mai’s class times and bookings are absent from the response.

## UC18 - Book an available private slot

- **ID:** UC18
- **Diagram ref:** Flow 08
- **Actor(s):** Student
- **Preconditions:** The student has an active enrollment in the Flexible Private class.
- **Basic flow:**
  1. Open class availability.
  2. Select a slot and review its time, duration, and tuition terms.
  3. Confirm the booking.
  4. Recheck enrollment, slot availability, and tutor/student schedule conflicts.
  5. Save one booking in both calendars and notify the tutor through UC24.
- **Alternative flows:**
  - A taken or conflicting slot prompts another selection.
  - An existing booking opens directly.
  - An empty prepaid session balance is shown to the tutor; the tutor can update the balance manually.
  - **Cancellation:** The student may cancel a confirmed booking at least 2 hours before the lesson start time. Free cancellation removes the booking and reopens the slot. Cancellation less than 2 hours before the lesson is blocked; the system treats this as a No-show: the lesson remains on the calendar, the tutor marks attendance as No-show, and billing applies per tuition policy. After a lesson is completed, cancellation is not available.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - One student per slot, including concurrent requests.
  - Booking creates no tuition record and does not deduct a prepaid session.
  - Free cancellation requires at least 2 hours before the lesson start time. Late cancellation or no-show follows the class tuition policy.
  - Keep other students' personal details private.

### Developer self-tests

- **AC-18.01** - Have two accounts confirm the same slot and verify one success.
- **AC-18.02** - Retry and verify one booking.
- **AC-18.03** - Verify booking leaves prepaid session balance unchanged.
- **AC-18.04** - Cancel a booking more than 2 hours before the lesson and verify the slot reopens and no tuition is charged.
- **AC-18.05** - Attempt cancellation less than 2 hours before the lesson and verify it is blocked.

## UC19 — View personal attendance history

- **ID:** UC19 · **Diagram ref:** Flow 08 · View personal attendance history
- **Actor(s):** Student
- **Description:** Inspect the tutor’s saved attendance status for a specific past lesson.
- **Preconditions:**
  1. The student is signed in.
  2. Access to the selected class requires a linked enrollment.
- **Basic flow:**
  1. The student opens the portal and selects a linked class.
  2. The student chooses Attendance. The system lists that student’s past lessons in the class.
  3. The student selects one past lesson by date.
  4. The system verifies access to that student–lesson pair and reads the tutor’s latest saved status.
  5. The system displays the lesson and status in read-only form.
  6. The student finishes or returns to choose another item.
- **Alternative flows:**
  - **1a. No linked enrollment:** Request an invitation via Flow 03 and retry after acceptance.
  - **3a. No past lessons:** Show an empty history and return to class selection.
  - **4a. Entry unmarked:** Show Pending. Do not infer absence.
  - **4b. Lesson belongs to another learner:** The system withholds the entry and returns the student to their own attendance history.
- **Postconditions:**
  - *Success:* The student can read their own saved attendance status.
  - *Failure:* No student can change attendance from this view.
- **Special requirements:**
  - Check the signed-in student’s access to each requested lesson, including direct links.
  - Display an unmarked attendance entry as Pending.
  - Show the tutor’s latest saved correction when the student reloads the history.

### Developer self-tests

- **AC-19.01** — *Given* An was absent and Mai present at the same lesson. *When* Sign in as each student and open attendance for that lesson. *Then* An sees absent and Mai sees present. Each sees only their own status.
- **AC-19.02** — *Given* The tutor has saved a correction for An. *When* Reopen An's attendance history. *Then* An sees the corrected status for the same lesson.
- **AC-19.03** — *Given* An has no linked record yet. *When* Try to open class attendance. *Then* The portal directs An to Flow 03 before showing personal history.
- **AC-19.04** — *Given* An and Mai attended the same group lesson. *When* Use An’s account to request Mai’s attendance entry. *Then* Mai’s status is not returned and no attendance is modified.

## UC20 - View my tuition

- **ID:** UC20
- **Diagram ref:** Flow 08
- **Actor(s):** Student
- **Preconditions:** The student is signed in with a linked enrollment.
- **Basic flow:**
  1. Open Tuition and choose a class.
  2. Check access and show its tuition policy.
  3. Show calculated tuition amounts, periods, manually recorded payment details, and Paid/Unpaid status.
  4. For prepaid sessions, show sessions used and remaining.
  5. Open a record for details.
- **Alternative flows:**
  - No records shows an empty state.
  - Access denied returns to the student's available classes.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - Only personal tuition is visible.
  - Viewing creates no financial transactions.

### Developer self-tests

- **AC-20.01** - View calculated tuition, manually recorded payment details, and prepaid session balances.
- **AC-20.02** - Verify another student's records cannot be accessed.

## UC21 — Send a message with an image

- **ID:** UC21 · **Diagram ref:** Flow 09 · Image attachment in an existing conversation
- **Actor(s):** Sender and recipient (tutor or student with access to the thread)
- **Description:** Send an exercise image in a private or class thread and allow its intended recipients to open it.
- **Preconditions:**
  1. The sender is signed in and has posting access to an existing conversation.
  2. The selected image is accessible on the sender’s device. Test fixtures include supported and rejected files.
  3. For recipient checks, a second account has read access to the selected conversation.
- **Basic flow:**
  1. The sender opens the intended private or class thread and checks its destination.
  2. The sender selects Attach image, chooses a file and optionally enters a caption.
  3. The system validates the image content, supported format and configured size limit. It shows the selected image and its upload status in the sender’s draft.
  4. The system uploads the image. After success, the draft shows the image as ready to send. Draft content is private to the sender.
  5. The sender reviews the preview, caption and destination, then selects Send.
  6. The system verifies posting permission and that the completed attachment belongs to this sender’s draft. It publishes one message with its image in the selected thread.
  7. An authorized recipient opens the same thread and sees the message, its image preview and any caption.
  8. The recipient opens the preview. The system checks current thread access and serves the associated image. Reopening the thread shows the same saved message.
- **Alternative flows:**
  - **2a. Sender cancels or removes the image:** Remove it from the draft. If no content remains, disable Send. A text-only tutor reply follows UC22.
  - **3a. Unsupported, unreadable or oversized file:** Identify the reason, preserve the caption and offer file selection again. No message is published.
  - **4a. Upload fails or is interrupted:** Mark the attachment as failed, preserve the caption and offer Retry or Remove. Block sending the image until upload succeeds. Retry returns to step 4.
  - **5a. Sender exits before sending:** Keep the conversation free of the unpublished attachment. An uploaded draft does not give recipients access.
  - **6a. Permission lost:** Reject publication and inform the sender. No recipient sees the message or attachment.
  - **6b. Confirmation lost after Send:** Reload the thread and resolve the original send before retrying. If already published, show that message once.
  - **7a. Preview cannot load:** Show a retry action on the saved message. A recipient retry reloads the image without re-sending the message.
  - **8a. Viewer lacks thread access:** Deny both preview and image access, including from a copied attachment link.
- **Postconditions:**
  - *Success:* One message containing the selected image is visible in the intended thread. Its authorized recipients can open the image.
  - *Failure:* A failed upload or rejected send publishes no partial message. A later display failure leaves the successfully published message intact.
- **Special requirements:**
  - Publish the image only after upload completion and explicit Send.
  - Apply the conversation’s read permissions to both previews and full images.
  - Validate file content and configured limits on the server. Supported formats and maximum size are product configuration values.

### Developer self-tests

- **AC-21.01** — *Given* An has a supported exercise image and a private thread with her tutor. *When* attach it with a caption, wait for Ready and send once. *Then* exactly one message with the selected image and caption appears in that private thread.
- **AC-21.02** — *Given* An’s upload is in progress with a caption entered. *When* interrupt the upload and inspect the thread from the tutor’s account. *Then* An sees Failed and Retry, the caption remains available and the tutor sees neither a message nor the image.
- **AC-21.03** — *Given* The previous upload failed before publication. *When* restore connectivity, retry the upload and select Send once. *Then* one message and one attached image appear after refresh, with the original caption.
- **AC-21.04** — *Given* The tutor receives An’s private image and Mai is outside the thread. *When* open the preview as the tutor, then try the same image link as Mai. *Then* the tutor can view the selected image after reopening the thread and Mai receives no image data.
- **AC-21.05** — *Given* The tutor can post to a class thread and two students are members. *When* send an image without a caption and open it as each student. *Then* both members can view the image in the class thread. No private thread gains a copy.
- **AC-21.06** — *Given* The sender selects an unsupported file and then a file over the configured limit. *When* try each attachment, then replace it with a supported image. *Then* both invalid files are rejected before publication and the supported replacement can be sent.
- **AC-21.07** — *Given* The recipient sees a published message but the image request temporarily fails. *When* restore connectivity and retry viewing the image. *Then* the original image loads and the message count does not change.
- **AC-21.08** — *Given* The attachment is ready but the sender has not selected Send. *When* inspect the conversation as the recipient, then cancel as sender. *Then* neither the preview nor a message becomes visible to the recipient.

## UC22 — Reply to a student in the original thread

- **ID:** UC22 · **Diagram ref:** Flow 09 · Reply to a student in the original thread
- **Actor(s):** Tutor and student
- **Description:** Answer a student’s question in the class group or private conversation where it was posted.
- **Preconditions:**
  1. Messaging is available to the tutor.
  2. The tutor can access a thread containing the student’s question.
- **Basic flow:**
  1. The tutor opens Messages and selects the original class group or private student thread.
  2. The tutor reads the question and inspects any attached exercise.
  3. The tutor writes a reply in the selected conversation.
  4. The system displays the draft and thread destination. The tutor reviews the wording and recipients.
  5. The tutor selects Send. The system rechecks thread access and posts the approved wording to that same thread.
  6. The student opens the original thread and reads the saved reply.
- **Alternative flows:**
  - **3a. Use AI:** Request a draft in UC23, then return to step 4.
  - **4a. Edit required:** Edit the draft and repeat step 4.
  - **5a. Send fails:** Display the failure and offer retry. Check saved thread history before posting again.
  - **5b. Thread access changed:** The system prevents sending and reports that the destination is unavailable. The tutor must review the accessible conversations before trying again.
- **Postconditions:**
  - *Success:* One approved reply is visible to the intended thread participants.
  - *Failure:* A draft or failed send creates no new visible reply.
- **Special requirements:**
  - Publish the approved wording only in the original thread.
  - Restrict private replies to the tutor and student in that thread.
  - Keep unsent drafts hidden from students.

### Developer self-tests

- **AC-22.01** — *Given* A question was posted in a class group. *When* Write a reply, review the group destination and send. *Then* The reply appears in the originating class thread for its members.
- **AC-22.02** — *Given* A student asked a private question. *When* Edit the draft, review it again and send. *Then* The student sees the final wording in the private thread. No copy appears in the group.
- **AC-22.03** — *Given* The tutor has written a reply but is still reviewing it. *When* Open the conversation as the student before the tutor sends. *Then* The unsent reply is not visible to the student.
- **AC-22.04** — *Given* A tutor loses access to a private conversation while composing. *When* Attempt to send the draft. *Then* No reply appears in that thread or in a class group.

## UC23 — Prepare an AI-assisted reply

- **ID:** UC23 · **Diagram ref:** Flow 09 · Prepare an AI-assisted reply
- **Actor(s):** Tutor, assisted by the draft service
- **Description:** Prepare an editable answer to a student question for tutor review.
- **Preconditions:**
  1. The tutor can access the original question.
  2. The tutor chooses Use AI in UC22.
- **Basic flow:**
  1. The tutor selects the student’s question and any attached exercise in the original thread.
  2. The tutor chooses Use AI. The system requests a draft for the selected question and exercise.
  3. The system displays the suggested explanation privately to the tutor.
  4. The tutor checks the explanation against the exercise and edits the draft as needed.
  5. The system places the reviewed wording in the original composer and returns the tutor to UC22 for destination review.
  6. Only the tutor’s separate Send action in UC22 publishes the wording to the thread.
- **Alternative flows:**
  - **3a. Draft unavailable:** Show the failure and open the manual composer in UC22 step 3.
  - **4a. Incorrect explanation:** Rewrite the affected text or discard the draft and write manually.
  - **4b. Tutor discards the suggestion:** The system returns to the original manual composer in UC22. The tutor may write a new reply or leave the conversation.
- **Postconditions:**
  - *Success:* The tutor has an editable draft for the original conversation.
  - *Failure:* A failed request leaves the thread without a new reply.
- **Special requirements:**
  - Show the generated draft only to the tutor before sending.
  - Keep the draft associated with the question’s original thread.
  - Generating, editing or discarding a draft must never publish a message.

### Developer self-tests

- **AC-23.01** — *Given* A question includes an attached exercise. *When* Request an AI draft and inspect the draft before approval. *Then* A draft based on the question and exercise is available for tutor review. No message has been sent.
- **AC-23.02** — *Given* An AI draft is available. *When* Correct an error, review the destination and send through UC22. *Then* The student receives the tutor-approved version in the original thread.
- **AC-23.03** — *Given* The AI cannot supply a draft. *When* Take the manual fallback, write and send a reply. *Then* The tutor can complete UC22 in the same thread without an AI draft.
- **AC-23.04** — *Given* An AI suggestion is visible to the tutor. *When* Discard it and open the thread as the student. *Then* The student sees no suggestion or reply and the tutor can still compose manually.

## UC24 - View in-app notifications

- **ID:** UC24
- **Diagram ref:** Flow 10
- **Actor(s):** Tutor or Student
- **Preconditions:** The user is signed in.
- **Basic flow:**
  1. Show an unread count on the notification bell.
  2. Open the list with newest updates first.
  3. Show each message, creation time, and read/unread status.
  4. Select an update to open its related record and mark it read.
  5. Optionally choose Mark all as read.
- **Alternative flows:**
  - No notifications shows an empty state.
  - An unavailable record shows a brief message.
  - A load or mark-read failure provides a retry action.
- **Postconditions:** The confirmed action is saved and visible to authorized users. A rejected or canceled action preserves the existing records.
- **Business rules:**
  - Notify tutors of self-enrollment and private bookings.
  - Notify linked students of tutor-added enrollment, new fixed lessons, schedule changes, recorded tuition, and recorded payments.
  - Create updates after the source action succeeds and only for affected accounts.
  - Group series changes into one notification per recipient. Retrying the source action creates no duplicate updates.
  - Persist read status. Each recipient can access only their own list and authorized linked records.
  - A notification failure must not undo the saved source action.

### Developer self-tests

- **AC-24.01** - Change a series and verify one update per affected student.
- **AC-24.02** - Record tuition payment and verify its student receives the correct link.
- **AC-24.03** - Read an item and reload to verify the badge and read status.
- **AC-24.04** - Verify notification privacy across accounts.

## Cross-flow developer checks

| ID | Scenario | Expected outcome |
|---|---|---|
| E2E01 | Self-enroll in a published Fixed Group class and attend | One enrollment, eligible roster entry, tutor notification |
| E2E02 | Two students claim the last Fixed Private place | Exactly one enrollment succeeds |
| E2E03 | Create a 12-session Fixed Course and enroll a student | Twelve lessons and one course fee |
| E2E04 | Enroll in a Workshop and calculate its tuition | One event and one tuition record for the configured fee |
| E2E05 | Calculate scheduled-session or attended-session tuition for two lessons | The amount follows the class policy and attendance |
| E2E06 | Calculate hourly tuition for a 90-minute lesson | The amount follows the configured hourly rate; no payment is processed |
| E2E07 | Calculate monthly tuition for an enrollment | The amount follows the configured monthly fee and appears to tutor and student |
| E2E08 | Record ten remaining sessions, book, and complete two Present lessons | Booking leaves ten sessions; completion leaves eight; retries cause no extra deduction |
| E2E09 | Reschedule or cancel a fixed lesson | Calendars update and affected accounts receive one notification each |
| E2E10 | Record tuition and an offline payment | Recorded status and date appear to both roles; student receives updates |
| E2E11 | Access another student's tuition or notification reference | Access is denied |
| E2E12 | Accept an invitation for a learner with existing history | Original enrollment and history remain linked |
| E2E13 | Per-session policy: mark one absence as Absent and another as No-show | Absent is excused (not billed); No-show is billed at the frozen rate |
| E2E14 | Cancel a Flexible Private booking more than 2 hours before lesson | Booking removed, slot reopens, no tuition charge |
| E2E15 | Cancel a Flexible Private booking less than 2 hours before lesson | Cancellation blocked; tutor marks No-show through normal attendance |

Exercise every allowed class-type and tuition-policy combination, and verify unavailable combinations are rejected.
