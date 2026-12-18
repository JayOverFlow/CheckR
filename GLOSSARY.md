# CheckR

Classroom attendance and hall pass tracking for a single-teacher high school pilot.

## Language

### Roster & Sessions

**Section**:
A class group of **Students** that meets together (for example, "Grade 10 - Rizal").
_Avoid_: Class, cohort, group

**Default End Time**:
The optional recurring end time configured on a **Section** to pre-fill new **Class Sessions** and automatically close them when reached.
_Avoid_: Default schedule, bell time, auto-close time

**Student**:
An individual enrolled in one **Section** at a time, identified by full name and a unique **Scan Code**, and marked active or inactive.
_Avoid_: Learner, pupil, member

**Scan Code**:
A short, unique, opaque code assigned to a **Student** for QR scanning, containing no personal information; can be regenerated to invalidate a lost card without affecting past records.
_Avoid_: QR token, badge code, student code

**Class Session**:
A single meeting of one **Section** on a specific date, with a scheduled start time, an optional scheduled end time, an optional period or label, and a lifecycle state of Open or Closed.
_Avoid_: Meeting, period, day, attendance sheet

### Attendance

**Attendance Record**:
A **Student**'s recorded **Attendance Status** for a single **Class Session**, always capturing the exact time recorded and an optional note.
_Avoid_: Check-in, log entry

**Attendance Status**:
The attendance classification for a **Student** in a **Class Session**: Present, Late, Absent, or Excused.
_Avoid_: State, mark

**Unmarked**:
The temporary pre-close state of an active **Student** who has not yet been recorded in an Open **Class Session**; converts to Absent when the **Class Session** closes.
_Avoid_: Pending, missing, unscanned

**Late Grace Period**:
The configurable window after a **Class Session**'s scheduled start time during which a check-in is still classified as Present before switching to Late.
_Avoid_: Cutoff buffer, tardy window

### Hall Passes

**Hall Pass**:
A single out-of-room trip taken by a **Student** during a **Class Session**, recording the exact time out, exact time back upon return, a **Pass Reason**, and a **Hall Pass Status**.
_Avoid_: Room pass, exit slip, out-of-room log, activity log

**Pass Reason**:
The stated purpose of a **Hall Pass**, chosen from a fixed preset list (Restroom, Clinic, Errand, Office/Guidance, or Other with an optional note).
_Avoid_: Category, destination, activity type

**Hall Pass Status**:
The lifecycle state of a **Hall Pass**: Active (currently out of the room), Returned (back in the room with an exact return time logged), or Unreturned (the **Class Session** closed without the **Student** returning).
_Avoid_: Pass state, trip status

**Time Limit**:
The configurable maximum duration in minutes for an Active **Hall Pass** before it is flagged as **Over Time**.
_Avoid_: Overdue threshold, pass timeout, max limit

**Over Time**:
The derived condition of a **Hall Pass** whose elapsed duration has exceeded the configured **Time Limit**.
_Avoid_: Overdue, late, violation, expired pass
