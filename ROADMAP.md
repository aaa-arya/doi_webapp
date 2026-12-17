# DoAI Web Application — Phase-Wise Roadmap

## 1. Android Build Isolation
Putting the web application inside `web/` (`d:\Materials\Project\doai\web`) has **zero impact** on the Android app or APK/AAB build:
- Gradle only builds modules registered in `settings.gradle.kts` (`:app` and `:app:modules:*`).
- `web/` is completely outside `app/src/` and is never compiled, merged, or packaged into the APK.
- Recommended: deploy `web/` independently via **Firebase Hosting** (`firebase init hosting` pointing `public` to `web`).

---

## 2. Responsive Breakpoints (Desktop, Tablet, Mobile)
| Device | Width | Navigation Layout | Content Grid |
| :--- | :--- | :--- | :--- |
| **Desktop** | `≥ 1024px` | Fixed left sidebar (`240px`) | 2-column workspace (Live Task + Timeline / Lists) |
| **Tablet** | `768px – 1023px` | Compact rail / collapsible drawer | Responsive 2-column / stacked cards |
| **Mobile** | `< 768px` | Fixed bottom navigation bar (matching Android DoAI) | Single-column touch-friendly cards |

---

## 3. Feature Scope (Android-Only Features Removed)
### Included (Cross-Platform Web)
- **Authentication & Profile**: Firebase Auth (Google / Email), `personalInfo` (`name`, `userId`, `gender`, `age`, `wakeup`, `sleep`).
- **Daily Plan & Routine**: Live task card, Upcoming / Pending / Completed sections, Firestore real-time completion sync, clean duration formatting (`30 minutes`, `1 hour`, `2hr 20min`).
- **Focus Timer**: Countdown timer, circular progress, pause/resume/finish, Web Audio completion chime, Browser Notification alerts.
- **AI Routine Chat**: Connected to Firebase RTDB `/n8n_webhook` (`today_chat`, `daily_routine_generator`), sliding date-based chat history drawer, copy message, offline retry.
- **Progress & Friends**: Completion analytics, friend list, friend requests, and profile settings.
- **Sleep, Mood & Energy Tracker**: Manual Night & Day sleep logging, mood selector, 1–10 energy slider, and Progress preview synced with `users/{uid}/sleepMoodLogs/{ddMMyyyy}`.
- **Monthly Habit Tracker (Web)**: Spreadsheet-style daily habit grid (3-state checkboxes, create/edit/delete habits), Daily/Weekly/Donut SVG charts, Top 10 Habits, `users/{uid}/details/routineInfo` `tasks` auto-import (`name(duration)`), and Overall Wellness chart synced with `sleepMoodLogs`.

### Excluded (Android-Only Hardware/OS APIs)
- **App Lock / Focus Guard** (`UsageStatsManager`, `SYSTEM_ALERT_WINDOW` overlay, `AppBlockingMonitorService`, `AppBlockingAccessibilityService`).
- **Do Not Disturb (`NotificationManager` policy access)** & Android `AlarmManager` / `BOOT_COMPLETED` receivers.
- **Native Picture-in-Picture (PiP)** window mode.

---

## 4. Shared Firebase & Firestore Schema
- **Firebase Project**: `boardbuddy-42e1f`
- **Firestore**:
  - `users/{uid}/details/personalInfo` → `{ name, userId, gender, age, wakeup, sleep }`
  - `users/{uid}/routine/{ddMMyyyy}` → `{ routine: [ { task, start, end, description, category, priority, isCompleted } ] }`
  - `users/{uid}/conversations/chats/{ddMMyyyy}/{msgId}` → `{ user, bot, timestamp }`
  - `users/{uid}/friends` & `users/{uid}/friendRequests`
- **Realtime Database**:
  - `/n8n_webhook` → `{ daily_routine_generator, profile_chat_details, today_chat }`

---

## 5. Implementation Phases

### Phase 1 — Responsive Shell, Auth & Daily Plan *(Implemented)*
- [x] `web/ROADMAP.md` phase-wise specification.
- [x] Responsive HTML/CSS shell (`Desktop Sidebar` + `Tablet Rail` + `Mobile Bottom Nav`).
- [x] Firebase Web SDK v10 integration (`boardbuddy-42e1f`) with Google / Email Sign-In + interactive Demo Mode preview.
- [x] Daily Plan view: Live Task hero card, Upcoming / Pending / Completed task lists, real-time Firestore task completion toggle, and clean duration formatting.

### Phase 2 — Focus Timer & Browser Task Reminders *(Implemented)*
- [x] Full Focus Timer view with circular SVG progress, ±5m adjustments, pause/resume/finish, and Firestore completion sync.
- [x] Web Notification API permission, Web Audio chime & scheduled in-tab reminders when a task's start time arrives.

### Phase 3 — AI Routine Chat & Sliding History Drawer *(Implemented)*
- [x] Fetch webhook URLs from Realtime Database `/n8n_webhook`.
- [x] Send messages to `today_chat`, show typing indicator, offline retry button, and copy-to-clipboard.
- [x] Sliding chat history panel by date (`ddMMyyyy`) matching the Android app.

### Phase 4 — Progress, Friends & Profile Settings *(Implemented)*
- [x] Daily & 7-day routine consistency stats + category breakdown in Progress view.
- [x] Friends list, add by `@userId`, and accept/decline friend requests synced with Firestore.
- [x] Profile editor (`name`, `wakeup`, `sleep`) synced with `users/{uid}/details/personalInfo`.

### Phase 5 — Web-Only Advanced Features *(Implemented)*
- [x] **Command Palette (`Ctrl+K` / `⌘K`)**: Instant keyboard search across tabs, actions, and today's tasks.
- [x] **Dark Mode Toggle**: Persistent Light/Dark theme (`localStorage`).
- [x] **Ambient Focus Soundscape Mixer**: Offline Web Audio API synthesis (Brown Noise, Soft Rain, 40Hz Gamma Focus) + volume slider + Pomodoro 5m Auto-Break.
- [x] **Quick Add & Delete Task**: Create or remove routine tasks directly from the web Plan view (synced to Firestore).
- [x] **Calendar Export (`.ics`)**: Download today's routine as an `.ics` file for Google/Apple/Outlook Calendar.
