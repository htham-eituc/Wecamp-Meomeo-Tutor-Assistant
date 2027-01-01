# **TEST PLAN – MEOMEO TUTOR ASSISTANT**

## **1\. Objectives and Scope**

Verify that the core tutor management and AI-assisted tutoring workflows work reliably, maintain accurate data, and are ready for the final demonstration.

| Feature | Scope |
| ----- | ----- |
| Authentication & Authorization | Tutor and student registration, login, logout, and role-based access control. |
| Class Management | Create, edit, view, and archive classes. |
| Student Management | Manage student profiles, enroll students in classes by adding (manually) or link |
| Calendar & Scheduling | Schedule, reschedule, and cancel recurring lessons for Fixed-schedule classes; publish, edit, and close available time slots (with optional capacity limits) for Flexible classes; detect scheduling conflicts across all classes.  |
| Attendance Management | Record and update student attendance per lesson and view attendance history. |
| Tuition Calculation and Payment Tracking  | Calculate tuition based on class fee policies (per session, prepaid packages, monthly tuition, and fixed-price courses), generate bills, update payment status, and track unpaid bills, remaining session credits, and payment history. |
| Dashboard & Reporting | Display upcoming lessons, student statistics, attendance rates, tuition, and revenue overview. |
| Search & Filtering | Search and filter students, classes, lessons, and payment records. |
| Student Portal | Allow students to view enrolled classes, browse and self-book/cancel available slots in 1-1 class, and view their schedule, attendance log, generated bills  |

**Out of scope:** Exhaustive API testing, extensive test automation, large-scale performance testing, enterprise-grade security testing, payment gateway integration, full OCR benchmarking and unfinished features excluded from the release.

## **2\. Test Strategy**

### **2.1. Test Levels**

| Test Level | Testing Focus |
| ----- | ----- |
| Unit Testing (Optional) | Verify critical business logic and individual functions |
| Integration Testing | Verify interactions and data consistency between modules |
| System Testing | Verify the complete application through the user interface |
| Acceptance Testing | Verify that the application satisfies user requirements and acceptance criteria |

### **2.2. Test Types**

| Test Type | Testing Focus |
| ----- | ----- |
| Functional Testing | Verify features using valid, invalid and boundary inputs |
| Regression Testing | Re-execute affected test cases after bug fixes |

### **2.3. Testing Approaches**

| Testing Approach | Testing Focus |
| ----- | ----- |
| Manual Testing | Execute test cases through the user interface |
| End-to-End Testing | Verify complete tutor and student workflows |
| Cross-testing | Independently verify features implemented by other team members |

## Manual testing is the primary testing method. Detailed API testing and extensive test automation are optional.

## 

## **3\. Primary Demo Workflows**

| Workflow | Main Steps | Expected Result |
| ----- | ----- | ----- |
| Class Management | Create class → Enroll student (add and via link) → Schedule lesson and Student books flexible class → Record attendance → Issue tuition bill → Record payment → Check Student Portal | Attendance, tuition and payment records are accurate and consistent |
| AI-Assisted Tutoring | Student sends a mathematical question or image → Tutor selects AI Reply → Generate and review answer → Edit and send → Student receives reply | Messages are delivered, mathematical formulas render correctly, and AI responses require tutor confirmation |
| OCR-Assisted Tutoring | Send image → Generate reply with OCR enabled → Verify extraction and fallback behavior | OCR enriches the AI response when available and safely falls back to Gemini when unavailable |

## **4\. Test Environment and Data**

**Environment:**

* Frontend: ReactJS / TypeScript.  
* Backend: NodeJS / ExpressJS.  
* Database: PostgreSQL / Supabase.  
* AI Services: Gemini and PaddleOCR-VL.  
* Browser: Google Chrome.  
* Test Management: Google Sheets / Excel.  
* Defect Tracking: Jira Issues.

**Test Data:**

* Tutor and student accounts.  
* Classes with different tuition policies.  
* Valid and overlapping lesson schedules.  
* Different attendance statuses.  
* Paid and unpaid tuition bills.  
* Conversations, image attachments and mathematical questions with known answers.

Testing should be performed on the integrated release candidate using isolated test data. Expected financial results must be calculated independently.

## **5\. Entry and Exit Criteria**

### **Entry Criteria**

* The application and database are operational.  
* Features are implemented and ready for testing.  
* Test accounts and test data are prepared.  
* Required services and environment configurations are available.

### **Exit Criteria**

* All P0 test cases have been executed and passed.  
* No unresolved Critical or High severity defects remain.  
* Core business calculations and data consistency are verified.  
* Both primary end-to-end workflows pass.  
* AI replies require tutor review and explicit sending.  
* Remaining minor defects and limitations are documented.  
* The final demonstration has been successfully rehearsed.

## **6\. Test Activities**

| Phase | Activity | Responsible |
| ----- | ----- | ----- |
| Preparation | Identify priorities and prepare test cases and test data | Test Lead, Team Leader, Product Owner |
| Execution | Perform self-testing and cross-testing | All Team Members |
| Defect Resolution | Report, fix and retest defects | Developers & Testers |
| Final Verification | Perform regression and end-to-end testing | QA Coordinator & Team Lead |

## **7\. Defect Reporting and Management**

### **7.1. Reporting a Defect**

* ### Create a Jira issue with the type Bug and a short title describing the problem.

* ### Add a brief description, expected and actual results, and evidence if needed.

* ### Set the severity or priority and assign the responsible developer.

* ### Record the Jira issue key (e.g., WM-77) in the test case list.

### **7.2. Defect Resolution**

* ### Developers fix the bug and link the pull request to the Jira issue.

* ### Pull requests require approval and passing CI before merging.

* ### Testers retest the fix when the issue is In Review.

* ### Close the issue if the retest passes; otherwise, reopen it.

### **8\. Test Deliverables**

* Test Plan (Markdown)  
* Test Case List (Google Sheet)  
* Defect Reports (Jira Issues)  
* Test Summary (Markdown)

