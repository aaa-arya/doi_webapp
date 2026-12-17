import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
    getAuth,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    GoogleAuthProvider,
    signInWithPopup,
    signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
    getFirestore,
    doc,
    getDoc,
    getDocs,
    setDoc,
    deleteDoc,
    writeBatch,
    collection,
    query,
    orderBy,
    limit,
    onSnapshot,
    updateDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
    getDatabase,
    ref as rtdbRef,
    get as rtdbGet
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const rtdb = getDatabase(app);

let currentUser = null;
let isDemoMode = false;
let routineUnsubscribe = null;
let todayRoutine = [];

// ── Phase 2: Timer & Reminder State ────────────────────────────────────────
const RING_CIRCUMFERENCE = 2 * Math.PI * 96;
let timerTotalSec = 30 * 60;
let timerLeftSec = timerTotalSec;
let timerRunning = false;
let timerIntervalId = null;
let activeTimerTaskIndex = -1;
const notifiedTaskKeys = new Set();
let reminderCheckIntervalId = null;

// ── Phase 3: AI Chat State ─────────────────────────────────────────────────
const FALLBACK_TODAY_CHAT_URL = "https://qhfy8ktun4.app.n8n.cloud/webhook/createtodayrotuine";
let todayChatUrl = FALLBACK_TODAY_CHAT_URL;
let selectedChatDateKey = "";
let chatMessages = [];
let isChatWaiting = false;

const DEMO_ROUTINE = [
    { task: "Morning Hygiene", start: "06:00", end: "06:30", category: "Health", priority: "medium", isCompleted: true },
    { task: "Deep Study Session", start: "07:00", end: "08:00", category: "Study", priority: "high", isCompleted: false },
    { task: "Short Break", start: "08:00", end: "08:10", category: "Break", priority: "low", isCompleted: false },
    { task: "Project Work", start: "09:00", end: "11:20", category: "Work", priority: "high", isCompleted: false }
];

// ── DOM Elements ───────────────────────────────────────────────────────────
const homeScreen = document.getElementById("homeScreen");
const authScreen = document.getElementById("authScreen");
const appShell = document.getElementById("appShell");
const mobileNav = document.getElementById("mobileNav");
const authError = document.getElementById("authError");
const demoBadge = document.getElementById("demoBadge");

// ── Date & Duration Helpers (matching Android CommonFunc.java) ───────────────
function getTodayKey() {
    const d = new Date();
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    return `${dd}${mm}${yyyy}`;
}

function parseMinutes(hhmm) {
    if (!hhmm || !hhmm.includes(":")) return null;
    const [h, m] = hhmm.split(":").map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
}

function formatDuration(start, end) {
    const s = parseMinutes(start);
    const e = parseMinutes(end);
    if (s === null || e === null) return "";
    let diff = e - s;
    if (diff < 0) diff += 24 * 60;
    const hours = Math.floor(diff / 60);
    const mins = diff % 60;

    if (hours > 0 && mins > 0) return `${hours}hr ${mins}min`;
    if (hours > 0) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
    return `${mins} ${mins === 1 ? "minute" : "minutes"}`;
}

// ── Navigation ─────────────────────────────────────────────────────────────
function switchTab(tabName) {
    document.querySelectorAll(".tab-view").forEach(el => el.classList.add("hidden"));
    document.getElementById(`tab-${tabName}`)?.classList.remove("hidden");

    document.querySelectorAll("[data-tab]").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.tab === tabName);
    });

    const titles = {
        plan: "Today's Plan",
        timer: "Focus Timer",
        chat: "AI Routine Chat",
        progress: "Progress",
        tracker: "Sleep & Mood Tracker",
        habits: "Habit Tracker",
        friends: "Friends",
        profile: "Profile Settings"
    };
    document.getElementById("pageTitle").textContent = titles[tabName] || "DoAI";

    if (tabName === "progress") {
        renderProgressView();
    } else if (tabName === "tracker") {
        loadTrackerLogForDate(selectedTrackerDateKey || getTodayKey());
        loadRecentTrackerLogs();
    } else if (tabName === "habits") {
        loadHabitTrackerMonthWellness();
        renderHabitTracker();
    }
}

document.getElementById("btnHeaderProfile").addEventListener("click", () => switchTab("profile"));

document.querySelectorAll("[data-tab]").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// ── Auth Handlers ──────────────────────────────────────────────────────────
document.getElementById("emailLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    authError.classList.add("hidden");
    const email = document.getElementById("inputEmail").value.trim();
    const password = document.getElementById("inputPassword").value;
    try {
        await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
        authError.textContent = err.message;
        authError.classList.remove("hidden");
    }
});

document.getElementById("btnGoogleSignIn").addEventListener("click", async () => {
    authError.classList.add("hidden");
    try {
        await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (err) {
        authError.textContent = err.message;
        authError.classList.remove("hidden");
    }
});

document.getElementById("btnDemoMode").addEventListener("click", () => {
    isDemoMode = true;
    enterApp("Demo User");
    todayRoutine = DEMO_ROUTINE.map(t => ({ ...t }));
    renderPlan();
    selectedChatDateKey = getTodayKey();
    chatMessages = [
        { key: "demo1", user: "Help me plan my daily routine", bot: "I've organized your morning hygiene, deep study block, and project work!", timestamp: Date.now() - 60000 }
    ];
    updateChatHeaderState();
    renderChatMessages();
    renderDemoFriendsAndProfile();
    initTrackerDemo();
    initHabitTrackerDemo();
});

document.getElementById("btnSignOut").addEventListener("click", async () => {
    if (routineUnsubscribe) {
        routineUnsubscribe();
        routineUnsubscribe = null;
    }
    if (isDemoMode) {
        isDemoMode = false;
        showAuth();
        return;
    }
    await signOut(auth);
});

onAuthStateChanged(auth, (user) => {
    currentUser = user;
    if (user) {
        isDemoMode = false;
        enterApp(user.email || user.displayName || "DoAI User");
        subscribeTodayRoutine(user.uid);
        fetchN8nWebhookUrls();
        selectedChatDateKey = getTodayKey();
        loadChatsForDate(selectedChatDateKey);
        loadProfileInfo(user.uid);
        subscribeFriendsAndRequests(user.uid);
        initTrackerForUser();
        initHabitTrackerForUser(user.uid);
    } else if (!isDemoMode) {
        showHome();
    }
});

function showHome() {
    homeScreen?.classList.remove("hidden");
    authScreen.classList.add("hidden");
    appShell.classList.add("hidden");
    mobileNav.classList.add("hidden");
}

function showAuth() {
    homeScreen?.classList.add("hidden");
    authScreen.classList.remove("hidden");
    appShell.classList.add("hidden");
    mobileNav.classList.add("hidden");
}

function enterApp(label) {
    homeScreen?.classList.add("hidden");
    authScreen.classList.add("hidden");
    appShell.classList.remove("hidden");
    mobileNav.classList.remove("hidden");
    demoBadge.classList.toggle("hidden", !isDemoMode);
    document.getElementById("userEmailLabel").textContent = label;

    const dateLabel = new Date().toLocaleDateString(undefined, {
        weekday: "long",
        day: "numeric",
        month: "short"
    });
    document.getElementById("pageSubtitle").textContent = dateLabel;
}

// ── Firestore Routine Sync ─────────────────────────────────────────────────
function subscribeTodayRoutine(uid) {
    if (routineUnsubscribe) routineUnsubscribe();
    const ref = doc(db, "users", uid, "routine", getTodayKey());
    routineUnsubscribe = onSnapshot(ref, (snap) => {
        const data = snap.exists() ? snap.data() : null;
        todayRoutine = Array.isArray(data?.routine) ? data.routine : [];
        renderPlan();
        renderProgressView();
    }, (err) => {
        console.error("Failed loading routine:", err);
    });
}

async function toggleTaskCompleted(index) {
    if (index < 0 || index >= todayRoutine.length) return;
    todayRoutine[index].isCompleted = !todayRoutine[index].isCompleted;
    renderPlan();

    if (!isDemoMode && currentUser) {
        try {
            const ref = doc(db, "users", currentUser.uid, "routine", getTodayKey());
            await updateDoc(ref, { routine: todayRoutine });
        } catch (err) {
            console.error("Failed updating task:", err);
        }
    }
}

// ── Render Plan View ───────────────────────────────────────────────────────
function renderPlan() {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();

    let liveIndex = -1;
    const pending = [];
    const upcoming = [];
    const completed = [];

    todayRoutine.forEach((task, idx) => {
        const startMin = parseMinutes(task.start);
        const endMin = parseMinutes(task.end);

        if (task.isCompleted) {
            completed.push({ task, idx });
            return;
        }

        if (startMin !== null && endMin !== null) {
            let adjEnd = endMin < startMin ? endMin + 24 * 60 : endMin;
            if (liveIndex === -1 && nowMin >= startMin && nowMin < adjEnd) {
                liveIndex = idx;
                return;
            }
            if (adjEnd <= nowMin) {
                pending.push({ task, idx });
                return;
            }
        }
        upcoming.push({ task, idx });
    });

    // Live Task Card
    const liveTitle = document.getElementById("liveTaskTitle");
    const liveMeta = document.getElementById("liveTaskMeta");
    const btnLiveStartTimer = document.getElementById("btnLiveStartTimer");
    const btnLiveComplete = document.getElementById("btnLiveComplete");

    if (liveIndex !== -1) {
        const liveTask = todayRoutine[liveIndex];
        liveTitle.textContent = liveTask.task || "Active Task";
        const dur = formatDuration(liveTask.start, liveTask.end);
        liveMeta.textContent = `${liveTask.start} - ${liveTask.end}${dur ? " • " + dur : ""}`;
        btnLiveStartTimer.classList.remove("hidden");
        btnLiveStartTimer.onclick = () => startTimerForTask(liveIndex);
        btnLiveComplete.classList.remove("hidden");
        btnLiveComplete.onclick = () => toggleTaskCompleted(liveIndex);
    } else {
        liveTitle.textContent = "No active task right now";
        liveMeta.textContent = upcoming.length
            ? `Next: ${upcoming[0].task.task} at ${upcoming[0].task.start}`
            : "All caught up for today!";
        btnLiveStartTimer.classList.add("hidden");
        btnLiveComplete.classList.add("hidden");
    }

    syncPlanCategoryOptions();
    renderList("pendingList", "pendingCount", pending, "No pending tasks");
    renderList("upcomingList", "upcomingCount", upcoming, "No upcoming tasks");
    renderList("completedList", "completedCount", completed, "No completed tasks yet");
}

function syncPlanCategoryOptions() {
    const select = document.getElementById("planCategoryFilter");
    if (!select) return;
    const selected = select.value || "all";
    const categories = [...new Set(todayRoutine.map(item => (item.category || "General").trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b));
    select.innerHTML = '<option value="all">All categories</option>';
    categories.forEach(category => {
        const option = document.createElement("option");
        option.value = category.toLowerCase();
        option.textContent = category;
        select.appendChild(option);
    });
    select.value = categories.some(category => category.toLowerCase() === selected) ? selected : "all";
}

function matchesPlanFilter(task) {
    const search = (document.getElementById("planSearch")?.value || "").trim().toLowerCase();
    const category = document.getElementById("planCategoryFilter")?.value || "all";
    const matchesText = !search || [task.task, task.category, task.priority]
        .some(value => String(value || "").toLowerCase().includes(search));
    return matchesText && (category === "all" || (task.category || "General").trim().toLowerCase() === category);
}

document.getElementById("planSearch").addEventListener("input", () => renderPlan());
document.getElementById("planCategoryFilter").addEventListener("change", () => renderPlan());

function renderList(containerId, countId, entries, emptyText) {
    const container = document.getElementById(containerId);
    const visibleEntries = entries.filter(({ task }) => matchesPlanFilter(task));
    document.getElementById(countId).textContent = visibleEntries.length;
    container.innerHTML = "";

    if (visibleEntries.length === 0) {
        const hasFilters = Boolean(document.getElementById("planSearch").value.trim())
            || document.getElementById("planCategoryFilter").value !== "all";
        container.innerHTML = `<p class="empty-state">${hasFilters ? "No tasks match these filters" : emptyText}</p>`;
        return;
    }

    visibleEntries.forEach(({ task, idx }) => {
        const row = document.createElement("div");
        row.className = `task-row${task.isCompleted ? " completed" : ""}`;

        const duration = formatDuration(task.start, task.end);
        const prio = (task.priority || "").toLowerCase();
        const prioClass = prio === "high" ? "prio-high" : prio === "medium" ? "prio-medium" : "prio-low";

        row.innerHTML = `
            <div class="task-time-col">
                ${escapeHtml(task.start || "")}
                <span>${escapeHtml(task.end || "")}</span>
            </div>
            <div class="task-body">
                <div class="task-title">${escapeHtml(task.task || "Task")}</div>
                <div class="task-sub">
                    <span>${escapeHtml(duration)}</span>
                    ${task.category ? `<span class="task-category">${escapeHtml(task.category)}</span>` : ""}
                    ${prio ? `<span class="${prioClass}">• ${escapeHtml(prio)}</span>` : ""}
                </div>
            </div>
        `;

        if (!task.isCompleted) {
            const playBtn = document.createElement("button");
            playBtn.type = "button";
            playBtn.className = "btn-sm-play";
            playBtn.textContent = "▶ Focus";
            playBtn.addEventListener("click", () => startTimerForTask(idx));
            row.appendChild(playBtn);
        }

        const check = document.createElement("input");
        check.type = "checkbox";
        check.className = "task-check";
        check.checked = Boolean(task.isCompleted);
        check.addEventListener("change", () => toggleTaskCompleted(idx));
        row.appendChild(check);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn-icon-del";
        delBtn.title = "Delete task";
        delBtn.textContent = "✕";
        delBtn.addEventListener("click", () => deleteTask(idx));
        row.appendChild(delBtn);

        container.appendChild(row);
    });
}

// ── Phase 2: Focus Timer Logic ─────────────────────────────────────────────
const timerRingProgress = document.getElementById("timerRingProgress");
const timerDigits = document.getElementById("timerDigits");
const timerStatus = document.getElementById("timerStatus");
const timerTaskPill = document.getElementById("timerTaskPill");
const btnTimerToggle = document.getElementById("btnTimerToggle");
const btnTimerReset = document.getElementById("btnTimerReset");
const btnTimerFinish = document.getElementById("btnTimerFinish");

timerRingProgress.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
timerRingProgress.style.strokeDashoffset = "0";

function formatClock(totalSeconds) {
    const secs = Math.max(0, Math.floor(totalSeconds));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) {
        return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function updateTimerUI() {
    const formatted = formatClock(timerLeftSec);
    timerDigits.textContent = formatted;

    const fraction = timerTotalSec > 0 ? timerLeftSec / timerTotalSec : 0;
    const offset = RING_CIRCUMFERENCE * (1 - fraction);
    timerRingProgress.style.strokeDashoffset = String(offset);

    btnTimerToggle.textContent = timerRunning ? "⏸ Pause" : (timerLeftSec < timerTotalSec && timerLeftSec > 0 ? "▶ Resume" : "▶ Start");
    timerStatus.textContent = timerRunning ? "Focusing" : (timerLeftSec === 0 ? "Completed!" : (timerLeftSec < timerTotalSec ? "Paused" : "Ready"));
    btnTimerFinish.classList.toggle("hidden", activeTimerTaskIndex === -1);

    if (timerRunning) {
        const taskName = activeTimerTaskIndex !== -1 && todayRoutine[activeTimerTaskIndex]
            ? todayRoutine[activeTimerTaskIndex].task
            : "Focus";
        document.title = `${formatted} • ${taskName} — DoAI`;
    } else {
        document.title = "DoAI — AI Daily Routine & Focus";
    }
}

function startTimerForTask(index) {
    const task = todayRoutine[index];
    if (!task) return;

    stopTimerInterval();
    activeTimerTaskIndex = index;

    const startMin = parseMinutes(task.start);
    const endMin = parseMinutes(task.end);
    let durationMin = 30;
    if (startMin !== null && endMin !== null) {
        let diff = endMin - startMin;
        if (diff < 0) diff += 24 * 60;
        if (diff > 0) durationMin = diff;
    }

    timerTotalSec = durationMin * 60;
    timerLeftSec = timerTotalSec;
    timerTaskPill.textContent = `${task.task || "Task"} (${task.start || ""} - ${task.end || ""})`;

    switchTab("timer");
    startTimer();
}

function startTimer() {
    if (timerRunning) return;
    if (timerLeftSec <= 0) timerLeftSec = timerTotalSec;
    timerRunning = true;
    updateTimerUI();

    timerIntervalId = setInterval(() => {
        if (timerLeftSec > 0) {
            timerLeftSec--;
            updateTimerUI();
        }
        if (timerLeftSec <= 0) {
            stopTimerInterval();
            onTimerComplete();
        }
    }, 1000);
}

function stopTimerInterval() {
    timerRunning = false;
    if (timerIntervalId) {
        clearInterval(timerIntervalId);
        timerIntervalId = null;
    }
    updateTimerUI();
}

function onTimerComplete() {
    playCompletionChime();
    const taskName = activeTimerTaskIndex !== -1 && todayRoutine[activeTimerTaskIndex]
        ? todayRoutine[activeTimerTaskIndex].task
        : "Focus Session";
    sendBrowserNotification("Focus Session Complete!", `Great work finishing "${taskName}".`);

    if (activeTimerTaskIndex !== -1 && todayRoutine[activeTimerTaskIndex] && !todayRoutine[activeTimerTaskIndex].isCompleted) {
        toggleTaskCompleted(activeTimerTaskIndex);
    }

    const chkAutoBreak = document.getElementById("chkAutoBreak");
    if (chkAutoBreak && chkAutoBreak.checked && !timerTaskPill.textContent.startsWith("Break")) {
        activeTimerTaskIndex = -1;
        timerTaskPill.textContent = "Break • Relax for 5 minutes";
        timerTotalSec = 5 * 60;
        timerLeftSec = timerTotalSec;
        startTimer();
    }
}

btnTimerToggle.addEventListener("click", () => {
    if (timerRunning) {
        stopTimerInterval();
    } else {
        startTimer();
    }
});

btnTimerReset.addEventListener("click", () => {
    stopTimerInterval();
    timerLeftSec = timerTotalSec;
    updateTimerUI();
});

btnTimerFinish.addEventListener("click", () => {
    stopTimerInterval();
    if (activeTimerTaskIndex !== -1 && todayRoutine[activeTimerTaskIndex]) {
        if (!todayRoutine[activeTimerTaskIndex].isCompleted) {
            toggleTaskCompleted(activeTimerTaskIndex);
        }
        activeTimerTaskIndex = -1;
        timerTaskPill.textContent = "Free Focus Session";
    }
    timerLeftSec = timerTotalSec;
    updateTimerUI();
});

document.querySelectorAll("[data-preset]").forEach(btn => {
    btn.addEventListener("click", () => {
        stopTimerInterval();
        activeTimerTaskIndex = -1;
        timerTaskPill.textContent = "Free Focus Session";
        timerTotalSec = Number(btn.dataset.preset) * 60;
        timerLeftSec = timerTotalSec;
        updateTimerUI();
    });
});

document.querySelectorAll("[data-adjust]").forEach(btn => {
    btn.addEventListener("click", () => {
        const deltaSec = Number(btn.dataset.adjust) * 60;
        timerLeftSec = Math.max(60, timerLeftSec + deltaSec);
        if (!timerRunning || timerLeftSec > timerTotalSec) {
            timerTotalSec = Math.max(60, timerTotalSec + deltaSec);
        }
        updateTimerUI();
    });
});

// ── Web Audio Chime & Browser Task Reminders ───────────────────────────────
function playCompletionChime() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const notes = [523.25, 659.25, 783.99]; // C5, E5, G5
        notes.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sine";
            osc.frequency.value = freq;
            const startAt = ctx.currentTime + idx * 0.14;
            gain.gain.setValueAtTime(0.001, startAt);
            gain.gain.exponentialRampToValueAtTime(0.18, startAt + 0.03);
            gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.45);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(startAt);
            osc.stop(startAt + 0.48);
        });
    } catch (e) {
        console.warn("Audio chime unavailable:", e);
    }
}

function updateNotificationStatus() {
    const badge = document.getElementById("notifStatusBadge");
    if (!("Notification" in window)) {
        badge.textContent = "Not supported";
        return;
    }
    const perm = Notification.permission;
    badge.textContent = perm === "granted" ? "Enabled" : perm === "denied" ? "Blocked" : "Not enabled";
}

function sendBrowserNotification(title, body, taskIndex = -1) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const notif = new Notification(title, { body });
    notif.onclick = () => {
        window.focus();
        if (taskIndex !== -1) startTimerForTask(taskIndex);
        notif.close();
    };
}

document.getElementById("btnEnableReminders").addEventListener("click", async () => {
    if (!("Notification" in window)) return;
    await Notification.requestPermission();
    updateNotificationStatus();
});

document.getElementById("btnTestChime").addEventListener("click", async () => {
    playCompletionChime();
    if ("Notification" in window && Notification.permission !== "granted") {
        await Notification.requestPermission();
        updateNotificationStatus();
    }
    sendBrowserNotification("DoAI Reminder Active", "You'll be alerted when scheduled tasks start.");
});

function checkScheduledTaskReminders() {
    if (!todayRoutine.length) return;
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const todayKey = getTodayKey();

    todayRoutine.forEach((task, idx) => {
        if (!task || task.isCompleted) return;
        const startMin = parseMinutes(task.start);
        if (startMin === null || startMin !== nowMin) return;

        const uniqueKey = `${todayKey}_${idx}_${task.start}`;
        if (notifiedTaskKeys.has(uniqueKey)) return;
        notifiedTaskKeys.add(uniqueKey);

        playCompletionChime();
        sendBrowserNotification(
            `Time for: ${task.task || "Scheduled Task"}`,
            `${task.start} - ${task.end || ""} • Click to start focus timer`,
            idx
        );
    });
}

updateNotificationStatus();
updateTimerUI();
reminderCheckIntervalId = setInterval(checkScheduledTaskReminders, 15000);

// ── Phase 3: AI Chat, Sliding History Drawer, Copy & Offline Retry ─────────
const chatFeed = document.getElementById("chatFeed");
const chatEmptyState = document.getElementById("chatEmptyState");
const chatTypingIndicator = document.getElementById("chatTypingIndicator");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");
const btnSendChat = document.getElementById("btnSendChat");
const chatDrawer = document.getElementById("chatDrawer");
const chatDrawerBackdrop = document.getElementById("chatDrawerBackdrop");
const chatHistoryList = document.getElementById("chatHistoryList");
const chatDatePicker = document.getElementById("chatDatePicker");
const chatDateSubtitle = document.getElementById("chatDateSubtitle");

let toastTimeoutId = null;
function showToast(msg) {
    const toast = document.getElementById("webToast");
    toast.textContent = msg;
    toast.classList.remove("hidden");
    if (toastTimeoutId) clearTimeout(toastTimeoutId);
    toastTimeoutId = setTimeout(() => toast.classList.add("hidden"), 2200);
}

async function fetchN8nWebhookUrls() {
    try {
        const snap = await rtdbGet(rtdbRef(rtdb, "n8n_webhook"));
        if (snap.exists()) {
            const val = snap.val();
            if (val && val.today_chat) {
                todayChatUrl = val.today_chat;
            }
        }
    } catch (e) {
        console.warn("Using fallback n8n webhook URL:", e);
    }
}

function dateToKey(d) {
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    return `${dd}${mm}${d.getFullYear()}`;
}

function keyToDate(key) {
    if (!key || !/^\d{8}$/.test(key)) return null;
    const dd = Number(key.slice(0, 2));
    const mm = Number(key.slice(2, 4)) - 1;
    const yyyy = Number(key.slice(4, 8));
    return new Date(yyyy, mm, dd);
}

function formatKeyForDisplay(key) {
    const d = keyToDate(key);
    if (!d) return key;
    const todayKey = getTodayKey();
    const yest = new Date();
    yest.setDate(yest.getDate() - 1);
    const label = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    if (key === todayKey) return `Today • ${label}`;
    if (key === dateToKey(yest)) return `Yesterday • ${label}`;
    return label;
}

function updateChatHeaderState() {
    const todayKey = getTodayKey();
    if (!selectedChatDateKey) selectedChatDateKey = todayKey;
    const isToday = selectedChatDateKey === todayKey;
    chatDateSubtitle.textContent = isToday ? "Today" : `History • ${formatKeyForDisplay(selectedChatDateKey)}`;
    chatInput.disabled = !isToday || isChatWaiting;
    chatInput.placeholder = isToday ? "Ask DoAI to plan or adjust..." : "Viewing history (switch to Today to chat)";
    btnSendChat.disabled = !isToday || isChatWaiting;

    const d = keyToDate(selectedChatDateKey);
    if (d) {
        chatDatePicker.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
    chatDatePicker.max = new Date().toISOString().split("T")[0];
}

function getSavedChatDates(uid) {
    try {
        const raw = localStorage.getItem(`doai_chat_dates_${uid}`);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function saveChatDate(uid, key) {
    if (!uid || !key) return;
    const set = new Set(getSavedChatDates(uid));
    set.add(key);
    localStorage.setItem(`doai_chat_dates_${uid}`, JSON.stringify(Array.from(set)));
}

async function loadChatsForDate(dateKey) {
    selectedChatDateKey = dateKey || getTodayKey();
    updateChatHeaderState();
    chatMessages = [];
    renderChatMessages();

    if (isDemoMode || !currentUser) return;

    try {
        const colRef = collection(db, "users", currentUser.uid, "conversations", "chats", selectedChatDateKey);
        const snap = await getDocs(colRef);
        const loaded = [];
        snap.forEach(docSnap => {
            const d = docSnap.data();
            if (d.user || d.bot) {
                loaded.push({
                    key: docSnap.id,
                    user: d.user || "",
                    bot: d.bot || "",
                    timestamp: Number(d.timestamp) || Date.now()
                });
            }
        });

        if (loaded.length === 0) {
            const legacyRef = doc(db, "users", currentUser.uid, "conversations", selectedChatDateKey);
            const legacySnap = await getDoc(legacyRef);
            if (legacySnap.exists()) {
                const d = legacySnap.data();
                if (d.user || d.bot) {
                    loaded.push({
                        key: `conv_${selectedChatDateKey}`,
                        user: d.user || "",
                        bot: d.bot || "",
                        timestamp: Number(d.timestamp) || Date.now()
                    });
                }
            }
        }

        if (loaded.length > 0) {
            saveChatDate(currentUser.uid, selectedChatDateKey);
        }
        loaded.sort((a, b) => a.timestamp - b.timestamp);
        chatMessages = loaded;
        renderChatMessages();
    } catch (err) {
        console.warn("Error loading chats for date:", err);
    }
}

async function loadAvailableChatDates() {
    if (isDemoMode) {
        const todayKey = getTodayKey();
        const yest = new Date();
        yest.setDate(yest.getDate() - 1);
        renderHistoryDrawerList([
            { dateKey: todayKey, preview: chatMessages[0]?.user || "Today's routine chat", sortMillis: Date.now() },
            { dateKey: dateToKey(yest), preview: "Set up my morning routine schedule", sortMillis: yest.getTime() }
        ]);
        return;
    }

    if (!currentUser) return;
    chatHistoryList.innerHTML = `<p class="empty-state">Loading history...</p>`;

    const candidateKeys = new Set(getSavedChatDates(currentUser.uid));
    const previewByDate = {};
    const recentKeys = [];
    const recentPromises = [];

    for (let i = 0; i < 30; i++) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const key = dateToKey(d);
        recentKeys.push(key);
        const q = query(collection(db, "users", currentUser.uid, "conversations", "chats", key), limit(1));
        recentPromises.push(getDocs(q).catch(() => null));
    }

    const legacyPromise = getDocs(collection(db, "users", currentUser.uid, "conversations")).catch(() => null);
    const results = await Promise.all([...recentPromises, legacyPromise]);

    for (let i = 0; i < recentKeys.length; i++) {
        const snap = results[i];
        if (snap && !snap.empty) {
            const key = recentKeys[i];
            candidateKeys.add(key);
            const data = snap.docs[0].data();
            previewByDate[key] = data.user || data.bot || "";
        }
    }

    const legacySnap = results[results.length - 1];
    if (legacySnap) {
        legacySnap.forEach(docSnap => {
            if (/^\d{8}$/.test(docSnap.id)) {
                candidateKeys.add(docSnap.id);
                if (!previewByDate[docSnap.id]) {
                    const data = docSnap.data();
                    previewByDate[docSnap.id] = data.user || data.bot || "";
                }
            }
        });
    }

    const items = [];
    candidateKeys.forEach(key => {
        saveChatDate(currentUser.uid, key);
        const d = keyToDate(key);
        if (d) {
            items.push({
                dateKey: key,
                preview: previewByDate[key] || "",
                sortMillis: d.getTime()
            });
        }
    });

    items.sort((a, b) => b.sortMillis - a.sortMillis);
    renderHistoryDrawerList(items);
}

function renderHistoryDrawerList(items) {
    chatHistoryList.innerHTML = "";
    if (!items.length) {
        chatHistoryList.innerHTML = `<p class="empty-state">No previous chats found yet.</p>`;
        return;
    }

    items.forEach(item => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `history-date-card${item.dateKey === selectedChatDateKey ? " active" : ""}`;
        btn.innerHTML = `
            <div class="history-date-title">${escapeHtml(formatKeyForDisplay(item.dateKey))}</div>
            ${item.preview ? `<div class="history-date-preview">${escapeHtml(item.preview)}</div>` : ""}
        `;
        btn.addEventListener("click", () => {
            closeChatDrawer();
            loadChatsForDate(item.dateKey);
        });
        chatHistoryList.appendChild(btn);
    });
}

function openChatDrawer() {
    chatDrawer.classList.add("open");
    chatDrawerBackdrop.classList.add("open");
    loadAvailableChatDates();
}

function closeChatDrawer() {
    chatDrawer.classList.remove("open");
    chatDrawerBackdrop.classList.remove("open");
}

document.getElementById("btnToggleChatDrawer").addEventListener("click", () => {
    if (chatDrawer.classList.contains("open")) closeChatDrawer();
    else openChatDrawer();
});
chatDrawerBackdrop.addEventListener("click", closeChatDrawer);
document.getElementById("btnChatDrawerToday").addEventListener("click", () => {
    closeChatDrawer();
    loadChatsForDate(getTodayKey());
});
chatDatePicker.addEventListener("change", (e) => {
    const val = e.target.value;
    if (!val) return;
    const [yyyy, mm, dd] = val.split("-");
    closeChatDrawer();
    loadChatsForDate(`${dd}${mm}${yyyy}`);
});

async function copyChatText(text) {
    if (!text) return;
    try {
        await navigator.clipboard.writeText(text);
        showToast("Copied to clipboard");
    } catch {
        showToast("Unable to copy");
    }
}

function renderChatMessages() {
    Array.from(chatFeed.querySelectorAll(".chat-msg-row")).forEach(el => el.remove());
    chatEmptyState.classList.toggle("hidden", chatMessages.length > 0);

    chatMessages.forEach(msg => {
        const row = document.createElement("div");
        row.className = "chat-msg-row";

        if (msg.user) {
            const uWrap = document.createElement("div");
            uWrap.className = "chat-bubble-wrap user";
            uWrap.innerHTML = `<div class="chat-bubble user" title="Right-click or tap Copy">${escapeHtml(msg.user)}</div>`;
            uWrap.querySelector(".chat-bubble").addEventListener("contextmenu", (e) => {
                e.preventDefault();
                copyChatText(msg.user);
            });

            const uActions = document.createElement("div");
            uActions.className = "chat-bubble-actions user";
            const copyBtn = document.createElement("button");
            copyBtn.type = "button";
            copyBtn.className = "chat-action-pill";
            copyBtn.textContent = "Copy";
            copyBtn.onclick = () => copyChatText(msg.user);
            uActions.appendChild(copyBtn);

            row.appendChild(uWrap);
            row.appendChild(uActions);
        }

        if (msg.bot) {
            const bWrap = document.createElement("div");
            bWrap.className = "chat-bubble-wrap bot";
            bWrap.innerHTML = `<div class="chat-bubble bot" title="Right-click or tap Copy">${escapeHtml(msg.bot)}</div>`;
            bWrap.querySelector(".chat-bubble").addEventListener("contextmenu", (e) => {
                e.preventDefault();
                copyChatText(msg.bot);
            });

            const bActions = document.createElement("div");
            bActions.className = "chat-bubble-actions";
            const copyBtn = document.createElement("button");
            copyBtn.type = "button";
            copyBtn.className = "chat-action-pill";
            copyBtn.textContent = "Copy";
            copyBtn.onclick = () => copyChatText(msg.bot);
            bActions.appendChild(copyBtn);

            if (msg.failed && msg.user) {
                const retryBtn = document.createElement("button");
                retryBtn.type = "button";
                retryBtn.className = "chat-action-pill retry";
                retryBtn.textContent = "↻ Retry";
                retryBtn.onclick = () => retryChatMessage(msg);
                bActions.appendChild(retryBtn);
            }

            row.appendChild(bWrap);
            row.appendChild(bActions);
        }

        chatFeed.appendChild(row);
    });

    chatFeed.scrollTop = chatFeed.scrollHeight;
}

function setChatWaiting(waiting) {
    isChatWaiting = waiting;
    chatTypingIndicator.classList.toggle("hidden", !waiting);
    updateChatHeaderState();
}

async function sendChatMessage(text, existingMsg = null) {
    const trimmed = (text || "").trim();
    if (!trimmed || isChatWaiting) return;

    const todayKey = getTodayKey();
    if (selectedChatDateKey !== todayKey) {
        await loadChatsForDate(todayKey);
    }

    const msg = existingMsg || {
        key: `msg_${Date.now()}`,
        user: trimmed,
        bot: "",
        timestamp: Date.now(),
        failed: false
    };
    if (!existingMsg) {
        chatMessages.push(msg);
        if (currentUser) saveChatDate(currentUser.uid, todayKey);
    } else {
        msg.failed = false;
        msg.bot = "";
    }
    renderChatMessages();

    if (!navigator.onLine) {
        msg.failed = true;
        msg.bot = "No internet connection. Click Retry to resend.";
        renderChatMessages();
        return;
    }

    if (isDemoMode) {
        setChatWaiting(true);
        setTimeout(() => {
            setChatWaiting(false);
            msg.bot = `Demo AI reply for: "${trimmed}". Sign in with your DoAI account to sync live routines!`;
            renderChatMessages();
        }, 650);
        return;
    }

    if (!currentUser) return;
    setChatWaiting(true);

    try {
        const res = await fetch(todayChatUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ uid: currentUser.uid, message: trimmed })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const rawText = await res.text();
        let reply = rawText;
        let applyChange = false;

        try {
            let parsed = JSON.parse(rawText);
            if (Array.isArray(parsed) && parsed.length > 0) parsed = parsed[0];
            if (parsed && parsed.output && typeof parsed.output === "object") parsed = parsed.output;
            if (parsed && parsed.error) {
                throw new Error(parsed.message || "Error processing request");
            }
            if (parsed) {
                reply = parsed.reply || parsed.message || rawText;
                applyChange = Boolean(parsed.applyChange);
            }
        } catch (parseErr) {
            if (parseErr.message && !rawText.trim().startsWith("{") && !rawText.trim().startsWith("[")) {
                reply = rawText;
            }
        }

        setChatWaiting(false);
        msg.failed = false;
        msg.bot = reply || "Done!";
        renderChatMessages();
        if (applyChange) showToast("Routine updated!");
    } catch (err) {
        setChatWaiting(false);
        msg.failed = true;
        msg.bot = !navigator.onLine
            ? "No internet connection. Click Retry to resend."
            : "Connection error. Click Retry to try again.";
        renderChatMessages();
    }
}

function retryChatMessage(msg) {
    if (!msg || !msg.user || isChatWaiting) return;
    sendChatMessage(msg.user, msg);
}

chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = chatInput.value.trim();
    if (!val) return;
    chatInput.value = "";
    sendChatMessage(val);
});

document.querySelectorAll("[data-chat-chip]").forEach(btn => {
    btn.addEventListener("click", () => {
        sendChatMessage(btn.dataset.chatChip);
    });
});

// ── Phase 4: Progress, Friends & Profile ───────────────────────────────────
let myProfile = { name: "", userId: "", wakeup: "06:00 AM", sleep: "10:30 PM" };
let friendsUnsub = null;
let requestsUnsub = null;

let selectedProgressDateKey = "";

function getMoodEmojiShort(mood) {
    const m = String(mood || "").toLowerCase();
    if (m.includes("great") || m.includes("happy") || m.includes("amazing")) return "😄";
    if (m.includes("focus") || m.includes("good") || m.includes("calm")) return "🙂";
    if (m.includes("ok") || m.includes("neutral")) return "😐";
    if (m.includes("tired") || m.includes("low")) return "😴";
    if (m.includes("stress") || m.includes("bad") || m.includes("sad")) return "😔";
    return "•";
}

function getMoodScore(mood) {
    const m = String(mood || "").toLowerCase();
    if (!m) return 0;
    if (m.includes("great") || m.includes("happy") || m.includes("amazing")) return 5;
    if (m.includes("focus") || m.includes("good") || m.includes("calm")) return 4;
    if (m.includes("ok") || m.includes("neutral")) return 3;
    if (m.includes("tired") || m.includes("low")) return 2;
    if (m.includes("stress") || m.includes("bad") || m.includes("sad")) return 1;
    return 3;
}

function renderIndependentWellnessCharts(days, wellnessByKey, selectedDayKey) {
    const sleepChart = document.getElementById("progSleepChart");
    const moodChart = document.getElementById("progMoodChart");
    const energyChart = document.getElementById("progEnergyChart");

    if (sleepChart) {
        sleepChart.innerHTML = "";
        days.forEach((day) => {
            const w = wellnessByKey[day.key];
            const nightM = Number(w?.nightSleepMinutes) || 0;
            const dayM = Number(w?.daySleepMinutes) || 0;
            const totM = Number(w?.totalSleepMinutes) || (nightM + dayM);
            const nightPct = Math.min(100, Math.round((nightM / 600) * 100));
            const dayPct = Math.min(100 - nightPct, Math.round((dayM / 600) * 100));
            const hrsLabel = totM > 0 ? `${(totM / 60).toFixed(1).replace(/\.0$/, "")}h` : "—";
            const col = document.createElement("div");
            col.className = `wc-col${day.key === selectedDayKey ? " is-selected" : ""}`;
            col.title = `${day.label}: Night ${Math.floor(nightM / 60)}h ${nightM % 60}m, Day ${Math.floor(dayM / 60)}h ${dayM % 60}m`;
            col.innerHTML = `
                <span class="wc-val">${hrsLabel}</span>
                <div class="wc-track">
                    <div class="wc-seg-day" style="height: ${dayPct}%;"></div>
                    <div class="wc-seg-night" style="height: ${nightPct}%;"></div>
                </div>
                <span class="wc-day">${escapeHtml(day.label)}</span>
            `;
            sleepChart.appendChild(col);
        });
    }

    if (moodChart) {
        moodChart.innerHTML = "";
        days.forEach((day) => {
            const w = wellnessByKey[day.key];
            const score = getMoodScore(w?.mood);
            const pct = score > 0 ? Math.round((score / 5) * 100) : 0;
            const emoji = w?.mood ? getMoodEmojiShort(w.mood) : "—";
            const col = document.createElement("div");
            col.className = `wc-col${day.key === selectedDayKey ? " is-selected" : ""}`;
            col.title = `${day.label}: ${w?.mood || "No mood logged"}`;
            col.innerHTML = `
                <span class="wc-val">${emoji}</span>
                <div class="wc-track">
                    <div class="wc-fill-mood" style="height: ${pct}%;"></div>
                </div>
                <span class="wc-day">${escapeHtml(day.label)}</span>
            `;
            moodChart.appendChild(col);
        });
    }

    if (energyChart) {
        energyChart.innerHTML = "";
        let energySum = 0;
        let energyCount = 0;
        days.forEach((day) => {
            const w = wellnessByKey[day.key];
            const energy = Number(w?.energyLevel) || 0;
            if (energy > 0) {
                energySum += energy;
                energyCount++;
            }
            const pct = Math.min(100, Math.round((energy / 10) * 100));
            const col = document.createElement("div");
            col.className = `wc-col${day.key === selectedDayKey ? " is-selected" : ""}`;
            col.title = `${day.label}: Energy ${energy > 0 ? `${energy}/10` : "No log"}`;
            col.innerHTML = `
                <span class="wc-val">${energy > 0 ? energy : "—"}</span>
                <div class="wc-track">
                    <div class="wc-fill-energy" style="height: ${pct}%;"></div>
                </div>
                <span class="wc-day">${escapeHtml(day.label)}</span>
            `;
            energyChart.appendChild(col);
        });
        const energyAvgBadge = document.getElementById("progEnergyAvgBadge");
        if (energyAvgBadge) {
            energyAvgBadge.textContent = energyCount > 0 ? `Avg: ${(energySum / energyCount).toFixed(1)}/10` : "Avg: —";
        }
    }
}

function getHabitPctForDate(dateObj) {
    const habits = htState?.habits || [];
    if (habits.length === 0) return 0;
    const checks = htGetChecks(dateObj.getFullYear(), dateObj.getMonth());
    const dayNum = dateObj.getDate();
    let done = 0;
    for (let i = 0; i < habits.length; i++) {
        if (checks[`${i}_${dayNum}`] === 1) done++;
    }
    return Math.round((done * 100) / habits.length);
}

async function renderProgressView() {
    const todayKey = getTodayKey();
    if (!selectedProgressDateKey) selectedProgressDateKey = todayKey;

    const days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        days.push({
            date: d,
            key: dateToKey(d),
            dayNum: String(d.getDate()),
            label: d.toLocaleDateString(undefined, { weekday: "short" }),
            isToday: dateToKey(d) === todayKey
        });
    }

    if (!days.some(d => d.key === selectedProgressDateKey)) {
        selectedProgressDateKey = todayKey;
    }

    // Load 7-day routine + sleep/mood logs
    const routinesByKey = { [todayKey]: todayRoutine };
    const wellnessByKey = {};

    if (isDemoMode) {
        const demoPcts = [80, 65, 90, 50, 75, 85];
        days.slice(0, 6).forEach((day, idx) => {
            const p = demoPcts[idx];
            const total = 6;
            const done = Math.round((p * total) / 100);
            routinesByKey[day.key] = Array.from({ length: total }, (_, k) => ({
                task: `Task ${k + 1}`,
                start: `${String(7 + k * 2).padStart(2, "0")}:00`,
                end: `${String(8 + k * 2).padStart(2, "0")}:00`,
                category: ["Study", "Workout", "Habit", "Personal"][k % 4],
                isCompleted: k < done
            }));
            wellnessByKey[day.key] = demoTrackerLogs[day.key] || {
                totalSleepMinutes: 390 + (idx % 3) * 45,
                nightSleepMinutes: 375 + (idx % 3) * 45,
                daySleepMinutes: 15,
                mood: ["Focused", "Good", "Great", "Tired", "Calm", "Focused"][idx],
                energyLevel: [7, 8, 9, 5, 7, 8][idx]
            };
        });
        if (demoTrackerLogs[todayKey]) wellnessByKey[todayKey] = demoTrackerLogs[todayKey];
    } else if (currentUser) {
        const [routineSnaps, wellnessSnaps] = await Promise.all([
            Promise.all(days.map(day => (
                day.key === todayKey
                    ? Promise.resolve(null)
                    : getDoc(doc(db, "users", currentUser.uid, "routine", day.key)).catch(() => null)
            ))),
            Promise.all(days.map(day => (
                getDoc(doc(db, "users", currentUser.uid, "sleepMoodLogs", day.key)).catch(() => null)
            )))
        ]);

        days.forEach((day, idx) => {
            if (day.key !== todayKey) {
                const snap = routineSnaps[idx];
                routinesByKey[day.key] = snap && snap.exists() ? (snap.data()?.routine || []) : [];
            }
            const wSnap = wellnessSnaps[idx];
            if (wSnap && wSnap.exists()) wellnessByKey[day.key] = wSnap.data();
        });
    }

    const dayPcts = days.map(day => {
        const list = routinesByKey[day.key] || [];
        const done = list.filter(x => x && x.isCompleted).length;
        return list.length > 0 ? Math.round((done * 100) / list.length) : 0;
    });

    // Render 7-Day Date Selector Strip
    const dateStrip = document.getElementById("progressDateStrip");
    if (dateStrip) {
        dateStrip.innerHTML = "";
        days.forEach((day, idx) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `progress-date-pill${day.key === selectedProgressDateKey ? " active" : ""}${dayPcts[idx] > 0 ? " has-data" : ""}`;
            btn.innerHTML = `
                <span class="pdp-num">${escapeHtml(day.dayNum)}</span>
                <span class="pdp-day">${escapeHtml(day.label)}</span>
                <span class="pdp-dot"></span>
            `;
            btn.addEventListener("click", () => {
                selectedProgressDateKey = day.key;
                renderProgressView();
            });
            dateStrip.appendChild(btn);
        });
    }

    const selectedIdx = days.findIndex(d => d.key === selectedProgressDateKey);
    const selectedDay = days[selectedIdx] || days[6];
    const selectedRoutine = routinesByKey[selectedDay.key] || [];

    const total = selectedRoutine.length;
    const completed = selectedRoutine.filter(t => t && t.isCompleted).length;
    const pct = total > 0 ? Math.round((completed * 100) / total) : 0;

    let totalMinutes = 0;
    const categoryStats = {};
    selectedRoutine.forEach(t => {
        if (!t) return;
        const s = parseMinutes(t.start);
        const e = parseMinutes(t.end);
        if (s !== null && e !== null) {
            let diff = e - s;
            if (diff < 0) diff += 24 * 60;
            totalMinutes += diff;
        }
        const cat = t.category || "General";
        if (!categoryStats[cat]) categoryStats[cat] = { done: 0, total: 0 };
        categoryStats[cat].total++;
        if (t.isCompleted) categoryStats[cat].done++;
    });

    // Streak (consecutive days from Today backwards with > 0% completion)
    let streak = 0;
    for (let i = dayPcts.length - 1; i >= 0; i--) {
        if (dayPcts[i] > 0) streak++;
        else break;
    }

    // Best Day in 7-day window
    let bestIdx = 0;
    dayPcts.forEach((p, idx) => {
        if (p >= dayPcts[bestIdx]) bestIdx = idx;
    });
    const bestDay = days[bestIdx];
    const bestPct = dayPcts[bestIdx] || 0;

    // Hero & Mini Cards
    document.getElementById("statCompletionPct").textContent = `${pct}%`;
    document.getElementById("statCompletionBar").style.width = `${pct}%`;
    document.getElementById("statTasksCount").textContent = `${completed} / ${total} tasks done`;
    document.getElementById("progHeroBadge").textContent = selectedDay.isToday
        ? "Today"
        : `${selectedDay.label}, ${selectedDay.dayNum}`;

    const hrs = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    document.getElementById("statPlannedTime").textContent = hrs > 0
        ? (mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`)
        : `${mins}m`;
    document.getElementById("statStreakVal").textContent = `${streak}d`;
    document.getElementById("statBestDayShort").textContent = bestPct > 0 ? `${bestDay.label} • ${bestPct}%` : "—";

    const remainPct = total > 0 ? Math.max(0, 100 - pct) : 0;
    document.getElementById("statRemainPct").textContent = `${remainPct}%`;
    document.getElementById("statCompletedMiniPct").textContent = `${pct}%`;
    document.getElementById("statHabitsPct").textContent = `${getHabitPctForDate(selectedDay.date)}%`;

    // Weekly Bar Chart + Avg Badge
    const weeklyAvg = Math.round(dayPcts.reduce((a, b) => a + b, 0) / dayPcts.length);
    const avgBadge = document.getElementById("progWeeklyAvgBadge");
    if (avgBadge) avgBadge.textContent = `Avg: ${weeklyAvg}%`;

    const weeklyBars = document.getElementById("weeklyBars");
    weeklyBars.innerHTML = "";
    days.forEach((day, idx) => {
        const p = dayPcts[idx];
        const col = document.createElement("div");
        col.className = "week-col";
        col.innerHTML = `
            <span class="week-pct-tag">${p}%</span>
            <div class="week-bar-track" title="${day.label}: ${p}%">
                <div class="week-bar-fill${day.key === selectedDay.key ? " is-selected" : ""}" style="height: ${Math.max(4, p)}%;"></div>
            </div>
            <span class="week-day-label">${escapeHtml(day.label)}</span>
        `;
        weeklyBars.appendChild(col);
    });

    // Task Type Progress Donut + Category Bars
    const donutArc = document.getElementById("progDonutArc");
    const donutPct = document.getElementById("progDonutPct");
    if (donutArc && donutPct) {
        const circ = 2 * Math.PI * 48;
        donutArc.style.strokeDasharray = `${circ}`;
        donutArc.style.strokeDashoffset = `${circ * (1 - pct / 100)}`;
        donutPct.textContent = `${pct}%`;
    }

    const catEntries = Object.entries(categoryStats);
    const catCountBadge = document.getElementById("progCatCountBadge");
    if (catCountBadge) catCountBadge.textContent = `${catEntries.length} ${catEntries.length === 1 ? "type" : "types"}`;

    const catContainer = document.getElementById("categoryBreakdown");
    catContainer.innerHTML = "";
    if (catEntries.length === 0) {
        catContainer.innerHTML = `<p class="empty-state">No tasks planned for this day</p>`;
    } else {
        catEntries.forEach(([cat, st]) => {
            const catPct = Math.round((st.done * 100) / st.total);
            const row = document.createElement("div");
            row.className = "cat-progress-row";
            row.innerHTML = `
                <div class="cat-progress-top">
                    <strong>${escapeHtml(cat)}</strong>
                    <span>${st.done}/${st.total} (${catPct}%)</span>
                </div>
                <div class="cat-progress-track">
                    <div class="cat-progress-fill" style="width: ${catPct}%;"></div>
                </div>
            `;
            catContainer.appendChild(row);
        });
    }

    // 3 Independent Charts: Day & Night Sleep, Mood, Energy Level
    renderIndependentWellnessCharts(days, wellnessByKey, selectedDay.key);

    updateProgressSleepMoodPreview(wellnessByKey[selectedDay.key] || null);

    // Top Performer / Best Day Card
    const bestTitle = document.getElementById("progBestDayTitle");
    const bestSub = document.getElementById("progBestDaySubtitle");
    const bestChip = document.getElementById("progBestDayChip");
    if (bestTitle && bestSub && bestChip) {
        if (bestPct > 0) {
            bestTitle.textContent = `Best Day: ${bestDay.label}, ${bestDay.dayNum}`;
            bestSub.textContent = `${bestPct}% routine completion — your highest consistency in the last 7 days.`;
            bestChip.textContent = `${bestPct}% Peak`;
        } else {
            bestTitle.textContent = "Best Day: —";
            bestSub.textContent = "Complete tasks to build your 7-day peak.";
            bestChip.textContent = "Top Day";
        }
    }
}

// ── Profile Settings ───────────────────────────────────────────────────────
function to24HourInput(time12h) {
    if (!time12h) return "06:00";
    const m = String(time12h).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!m) return "06:00";
    let h = Number(m[1]);
    const min = m[2];
    const mer = (m[3] || "").toUpperCase();
    if (mer === "PM" && h < 12) h += 12;
    if (mer === "AM" && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${min}`;
}

function to12HourDisplay(time24h) {
    if (!time24h || !time24h.includes(":")) return "06:00 AM";
    const [hStr, min] = time24h.split(":");
    let h = Number(hStr);
    const mer = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return `${String(h).padStart(2, "0")}:${min} ${mer}`;
}

async function loadProfileInfo(uid) {
    try {
        const snap = await getDoc(doc(db, "users", uid, "details", "personalInfo"));
        if (snap.exists()) {
            const d = snap.data();
            myProfile = {
                name: d.name || "",
                userId: d.userId || "",
                wakeup: d.wakeup || "06:00 AM",
                sleep: d.sleep || "10:30 PM"
            };
            applyProfileToForm();
        }
    } catch (err) {
        console.warn("Failed loading personalInfo:", err);
    }
}

function applyProfileToForm() {
    document.getElementById("profName").value = myProfile.name || "";
    document.getElementById("profWakeup").value = to24HourInput(myProfile.wakeup);
    document.getElementById("profSleep").value = to24HourInput(myProfile.sleep);
    document.getElementById("profileUserIdBadge").textContent = myProfile.userId ? `@${myProfile.userId}` : "@user";
}

document.getElementById("profileForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("profName").value.trim();
    const wakeup = to12HourDisplay(document.getElementById("profWakeup").value);
    const sleep = to12HourDisplay(document.getElementById("profSleep").value);

    myProfile = { ...myProfile, name, wakeup, sleep };
    if (isDemoMode) {
        showToast("Profile updated (Demo)");
        return;
    }
    if (!currentUser) return;

    try {
        await setDoc(doc(db, "users", currentUser.uid, "details", "personalInfo"), {
            name,
            wakeup,
            sleep
        }, { merge: true });
        showToast("Profile saved!");
    } catch (err) {
        showToast("Failed to save profile");
    }
});

// ── Friends & Friend Requests ──────────────────────────────────────────────
function subscribeFriendsAndRequests(uid) {
    if (friendsUnsub) friendsUnsub();
    if (requestsUnsub) requestsUnsub();

    friendsUnsub = onSnapshot(collection(db, "users", uid, "friends"), (snap) => {
        const list = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() }));
        renderFriendsList(list);
    });

    requestsUnsub = onSnapshot(collection(db, "users", uid, "friendRequests"), (snap) => {
        const list = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() }));
        renderFriendRequests(list);
    });
}

function renderDemoFriendsAndProfile() {
    myProfile = { name: "Arya", userId: "arya_dev", wakeup: "06:00 AM", sleep: "10:30 PM" };
    applyProfileToForm();
    renderFriendRequests([
        { id: "demo_req", fromUid: "demo_req", fromName: "Alex Rivera", fromUserId: "alex_study" }
    ]);
    renderFriendsList([
        { id: "demo_f1", name: "Samira Khan", userId: "samira" },
        { id: "demo_f2", name: "Rohan Patel", userId: "rohan_p" }
    ]);
}

function renderFriendRequests(requests) {
    document.getElementById("requestsCount").textContent = requests.length;
    const container = document.getElementById("friendRequestsList");
    container.innerHTML = "";
    if (!requests.length) {
        container.innerHTML = `<p class="empty-state">No incoming requests</p>`;
        return;
    }

    requests.forEach(req => {
        const fromUid = req.fromUid || req.id;
        const fromName = req.fromName || "DoAI User";
        const fromUserId = req.fromUserId || "";
        const row = document.createElement("div");
        row.className = "person-row";
        row.innerHTML = `
            <div class="person-left">
                <div class="person-avatar">${escapeHtml(fromName.charAt(0).toUpperCase())}</div>
                <div>
                    <div class="person-name">${escapeHtml(fromName)}</div>
                    <div class="person-sub">${fromUserId ? "@" + escapeHtml(fromUserId) : ""}</div>
                </div>
            </div>
            <div style="display: flex; gap: 6px;">
                <button type="button" class="btn btn-primary btn-accept" style="padding: 6px 10px; font-size: 12px;">Accept</button>
                <button type="button" class="btn btn-secondary btn-decline" style="padding: 6px 10px; font-size: 12px;">Decline</button>
            </div>
        `;
        row.querySelector(".btn-accept").onclick = () => acceptFriendRequest({ fromUid, fromName, fromUserId });
        row.querySelector(".btn-decline").onclick = () => declineFriendRequest(fromUid);
        container.appendChild(row);
    });
}

function renderFriendsList(friends) {
    document.getElementById("friendsCount").textContent = friends.length;
    const container = document.getElementById("friendsList");
    container.innerHTML = "";
    if (!friends.length) {
        container.innerHTML = `<p class="empty-state">No friends connected yet</p>`;
        return;
    }

    friends.forEach(f => {
        const name = f.name || "Friend";
        const row = document.createElement("div");
        row.className = "person-row";
        row.innerHTML = `
            <div class="person-left">
                <div class="person-avatar">${escapeHtml(name.charAt(0).toUpperCase())}</div>
                <div>
                    <div class="person-name">${escapeHtml(name)}</div>
                    <div class="person-sub">${f.userId ? "@" + escapeHtml(f.userId) : ""}</div>
                </div>
            </div>
            <span class="count-pill">Connected</span>
        `;
        container.appendChild(row);
    });
}

document.getElementById("addFriendForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("inputFriendId");
    let cleanId = input.value.trim().replace(/^@/, "").toLowerCase();
    if (!cleanId) return;

    if (isDemoMode) {
        input.value = "";
        showToast(`Friend request sent to @${cleanId} (Demo)`);
        return;
    }
    if (!currentUser) return;

    if (myProfile.userId && cleanId === myProfile.userId.toLowerCase()) {
        showToast("You cannot add yourself");
        return;
    }

    try {
        const uSnap = await getDoc(doc(db, "usernames", cleanId));
        if (!uSnap.exists() || !uSnap.data()?.uid) {
            showToast(`No user found with ID @${cleanId}`);
            return;
        }
        const targetUid = uSnap.data().uid;
        await setDoc(doc(db, "users", targetUid, "friendRequests", currentUser.uid), {
            fromUid: currentUser.uid,
            fromUserId: myProfile.userId || "",
            fromName: myProfile.name || "DoAI User",
            timestamp: Date.now()
        });
        input.value = "";
        showToast(`Request sent to @${cleanId}`);
    } catch (err) {
        showToast("Failed to send request");
    }
});

async function acceptFriendRequest({ fromUid, fromName, fromUserId }) {
    if (isDemoMode) {
        showToast(`Connected with ${fromName} (Demo)`);
        return;
    }
    if (!currentUser) return;

    const now = Date.now();
    const batch = writeBatch(db);
    batch.set(doc(db, "users", currentUser.uid, "friends", fromUid), {
        uid: fromUid,
        userId: fromUserId,
        name: fromName,
        connectedAt: now
    });
    batch.set(doc(db, "users", fromUid, "friends", currentUser.uid), {
        uid: currentUser.uid,
        userId: myProfile.userId || "",
        name: myProfile.name || "DoAI User",
        connectedAt: now
    });
    batch.delete(doc(db, "users", currentUser.uid, "friendRequests", fromUid));
    await batch.commit();
    showToast(`Connected with ${fromName}`);
}

async function declineFriendRequest(fromUid) {
    if (isDemoMode || !currentUser) return;
    await deleteDoc(doc(db, "users", currentUser.uid, "friendRequests", fromUid));
}

// ── Phase 5: Web-Only Advanced Features ────────────────────────────────────

// 1. Dark Mode / Theme Switcher
const btnThemeToggle = document.getElementById("btnThemeToggle");
const btnHomeThemeToggle = document.getElementById("btnHomeThemeToggle");
const SUN_ICON = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>';
const MOON_ICON = '<path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5a8.6 8.6 0 1 0 12 12Z"/>';

function applyTheme(theme) {
    const isDark = theme === "dark";
    if (isDark) {
        document.documentElement.dataset.theme = "dark";
    } else {
        delete document.documentElement.dataset.theme;
    }
    btnThemeToggle.querySelector("span").textContent = isDark ? "Light" : "Dark";
    btnThemeToggle.querySelector("svg").innerHTML = isDark ? SUN_ICON : MOON_ICON;
    if (btnHomeThemeToggle) {
        btnHomeThemeToggle.querySelector("svg").innerHTML = isDark ? SUN_ICON : MOON_ICON;
    }
}
applyTheme(localStorage.getItem("doai_theme") || "light");
function toggleTheme() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("doai_theme", next);
    applyTheme(next);
}
btnThemeToggle.addEventListener("click", toggleTheme);
btnHomeThemeToggle?.addEventListener("click", toggleTheme);

// ── Home Page Navigation, Showcase Tabs & Scroll Reveal ────────────────────
["btnHomeNavWeb", "btnHomeContinueWeb", "btnHomeBottomWeb"].forEach((id) => {
    document.getElementById(id)?.addEventListener("click", () => {
        showAuth();
        window.scrollTo({ top: 0, behavior: "smooth" });
    });
});
document.getElementById("btnBackToHome")?.addEventListener("click", () => {
    showHome();
    window.scrollTo({ top: 0, behavior: "smooth" });
});

document.querySelectorAll("[data-preview]").forEach((tab) => {
    tab.addEventListener("click", () => {
        const target = tab.dataset.preview;
        document.querySelectorAll("[data-preview]").forEach((t) => {
            const active = t.dataset.preview === target;
            t.classList.toggle("active", active);
            t.setAttribute("aria-selected", String(active));
        });
        document.querySelectorAll("[data-preview-panel]").forEach((panel) => {
            panel.classList.toggle("active", panel.dataset.previewPanel === target);
        });
    });
});

if ("IntersectionObserver" in window) {
    const revealObserver = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add("is-visible");
                    revealObserver.unobserve(entry.target);
                }
            });
        },
        { threshold: 0.12 }
    );
    document.querySelectorAll(".reveal").forEach((el) => revealObserver.observe(el));
} else {
    document.querySelectorAll(".reveal").forEach((el) => el.classList.add("is-visible"));
}

// 2. Quick Add & Delete Task
const addTaskModal = document.getElementById("addTaskModal");
function openAddTaskModal() {
    const now = new Date();
    const startH = String(now.getHours()).padStart(2, "0");
    const endD = new Date(now.getTime() + 60 * 60 * 1000);
    const endH = String(endD.getHours()).padStart(2, "0");
    const mins = String(now.getMinutes()).padStart(2, "0");
    document.getElementById("newTaskStart").value = `${startH}:${mins}`;
    document.getElementById("newTaskEnd").value = `${endH}:${mins}`;
    addTaskModal.classList.remove("hidden");
    document.getElementById("newTaskTitle").focus();
}
function closeAddTaskModal() {
    addTaskModal.classList.add("hidden");
}
document.getElementById("btnOpenAddTask").addEventListener("click", openAddTaskModal);
document.getElementById("btnCloseAddTask").addEventListener("click", closeAddTaskModal);
document.getElementById("btnCancelAddTask").addEventListener("click", closeAddTaskModal);
addTaskModal.addEventListener("click", (e) => {
    if (e.target === addTaskModal) closeAddTaskModal();
});

async function persistRoutine() {
    if (isDemoMode || !currentUser) return;
    await setDoc(doc(db, "users", currentUser.uid, "routine", getTodayKey()), {
        routine: todayRoutine
    }, { merge: true });
}

document.getElementById("addTaskForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const task = document.getElementById("newTaskTitle").value.trim();
    const start = document.getElementById("newTaskStart").value;
    const end = document.getElementById("newTaskEnd").value;
    const category = document.getElementById("newTaskCategory").value.trim() || "General";
    const priority = document.getElementById("newTaskPriority").value;
    if (!task || !start || !end) return;

    const newItem = {
        task,
        start,
        end,
        category,
        priority,
        description: formatDuration(start, end),
        isCompleted: false
    };
    todayRoutine.push(newItem);
    todayRoutine.sort((a, b) => (parseMinutes(a.start) ?? 0) - (parseMinutes(b.start) ?? 0));
    renderPlan();
    renderProgressView();
    closeAddTaskModal();
    document.getElementById("newTaskTitle").value = "";
    await persistRoutine();
    showToast("Task added to today's plan");
});

async function deleteTask(index) {
    if (index < 0 || index >= todayRoutine.length) return;
    todayRoutine.splice(index, 1);
    renderPlan();
    renderProgressView();
    await persistRoutine();
    showToast("Task removed");
}

// 3. Export Today's Routine to Calendar (.ics)
function exportRoutineIcs() {
    if (!todayRoutine.length) {
        showToast("No tasks to export");
        return;
    }
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");

    const lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//DoAI//Routine Planner//EN"
    ];

    todayRoutine.forEach((t, i) => {
        if (!t || !t.start || !t.end) return;
        const [sh, sm] = t.start.split(":");
        const [eh, em] = t.end.split(":");
        if (!sh || !sm || !eh || !em) return;

        const dtStart = `${y}${m}${d}T${sh.padStart(2, "0")}${sm.padStart(2, "0")}00`;
        let endDate = new Date(y, now.getMonth(), now.getDate());
        if ((parseMinutes(t.end) ?? 0) < (parseMinutes(t.start) ?? 0)) {
            endDate.setDate(endDate.getDate() + 1);
        }
        const ey = endDate.getFullYear();
        const emon = String(endDate.getMonth() + 1).padStart(2, "0");
        const ed = String(endDate.getDate()).padStart(2, "0");
        const dtEnd = `${ey}${emon}${ed}T${eh.padStart(2, "0")}${em.padStart(2, "0")}00`;

        lines.push("BEGIN:VEVENT");
        lines.push(`UID:doai-${y}${m}${d}-${i}@doai.app`);
        lines.push(`DTSTART:${dtStart}`);
        lines.push(`DTEND:${dtEnd}`);
        lines.push(`SUMMARY:${(t.task || "DoAI Task").replace(/\n/g, " ")}`);
        if (t.category) lines.push(`CATEGORIES:${t.category}`);
        lines.push("END:VEVENT");
    });

    lines.push("END:VCALENDAR");
    const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `doai-routine-${y}-${m}-${d}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported calendar (.ics)");
}
document.getElementById("btnExportIcs").addEventListener("click", exportRoutineIcs);

// 4. Ambient Focus Soundscape Mixer (Web Audio API)
let soundCtx = null;
let soundGain = null;
let soundNodes = [];
let activeSoundType = "off";

function stopAmbientSound() {
    soundNodes.forEach(n => {
        try { n.stop(); } catch { }
        try { n.disconnect(); } catch { }
    });
    soundNodes = [];
}

function startAmbientSound(type) {
    stopAmbientSound();
    activeSoundType = type;
    document.querySelectorAll("[data-sound]").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.sound === type);
    });
    if (type === "off") return;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!soundCtx) soundCtx = new AudioCtx();
    if (soundCtx.state === "suspended") soundCtx.resume();

    if (!soundGain) {
        soundGain = soundCtx.createGain();
        soundGain.connect(soundCtx.destination);
    }
    const vol = Number(document.getElementById("soundVolume").value) / 100;
    soundGain.gain.value = vol * 0.35;

    if (type === "gamma") {
        const osc1 = soundCtx.createOscillator();
        const osc2 = soundCtx.createOscillator();
        osc1.type = "sine";
        osc2.type = "sine";
        osc1.frequency.value = 200;
        osc2.frequency.value = 240; // 40Hz Gamma beat
        osc1.connect(soundGain);
        osc2.connect(soundGain);
        osc1.start();
        osc2.start();
        soundNodes.push(osc1, osc2);
        return;
    }

    const bufferSize = soundCtx.sampleRate * 2;
    const buffer = soundCtx.createBuffer(1, bufferSize, soundCtx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        if (type === "brown") {
            lastOut = (lastOut + 0.02 * white) / 1.02;
            data[i] = lastOut * 3.2;
        } else {
            data[i] = white * 0.45;
        }
    }

    const noise = soundCtx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    if (type === "rain") {
        const filter = soundCtx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.value = 950;
        filter.Q.value = 0.7;
        noise.connect(filter);
        filter.connect(soundGain);
    } else {
        noise.connect(soundGain);
    }

    noise.start();
    soundNodes.push(noise);
}

document.querySelectorAll("[data-sound]").forEach(btn => {
    btn.addEventListener("click", () => startAmbientSound(btn.dataset.sound));
});
document.getElementById("soundVolume").addEventListener("input", (e) => {
    if (soundGain) {
        soundGain.gain.value = (Number(e.target.value) / 100) * 0.35;
    }
});

// 5. Command Palette (Ctrl+K / Cmd+K)
const cmdModal = document.getElementById("cmdModal");
const cmdInput = document.getElementById("cmdInput");
const cmdList = document.getElementById("cmdList");
let currentCmdItems = [];

function openCmdPalette() {
    cmdModal.classList.remove("hidden");
    cmdInput.value = "";
    renderCmdList("");
    cmdInput.focus();
}

function closeCmdPalette() {
    cmdModal.classList.add("hidden");
}

function getCmdActions() {
    const actions = [
        { label: "📅 Go to Today's Plan", hint: "Tab", run: () => switchTab("plan") },
        { label: "⏱️ Go to Focus Timer", hint: "Tab", run: () => switchTab("timer") },
        { label: "✨ Go to AI Routine Chat", hint: "Tab", run: () => switchTab("chat") },
        { label: "📊 Go to Progress", hint: "Tab", run: () => switchTab("progress") },
        { label: "🌙 Go to Sleep & Mood Tracker", hint: "Tab", run: () => switchTab("tracker") },
        { label: "✅ Go to Monthly Habit Tracker", hint: "Tab", run: () => switchTab("habits") },
        { label: "👥 Go to Friends", hint: "Tab", run: () => switchTab("friends") },
        { label: "⚙️ Go to Profile Settings", hint: "Tab", run: () => switchTab("profile") },
        { label: "+ Add New Task to Today", hint: "Action", run: openAddTaskModal },
        { label: "📅 Export Today's Routine (.ics)", hint: "Calendar", run: exportRoutineIcs },
        { label: "🌙 Toggle Light / Dark Theme", hint: "Theme", run: () => btnThemeToggle.click() }
    ];
    todayRoutine.forEach((t, idx) => {
        if (t && !t.isCompleted) {
            actions.push({
                label: `▶ Focus: ${t.task || "Task"} (${t.start || ""})`,
                hint: "Start Timer",
                run: () => startTimerForTask(idx)
            });
        }
    });
    return actions;
}

function renderCmdList(queryText) {
    const q = (queryText || "").trim().toLowerCase();
    currentCmdItems = getCmdActions().filter(a => a.label.toLowerCase().includes(q));
    cmdList.innerHTML = "";
    currentCmdItems.forEach(item => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cmd-item";
        btn.innerHTML = `<span>${escapeHtml(item.label)}</span><span class="kbd-hint">${escapeHtml(item.hint)}</span>`;
        btn.onclick = () => {
            closeCmdPalette();
            item.run();
        };
        cmdList.appendChild(btn);
    });
}

document.getElementById("btnCmdPalette").addEventListener("click", openCmdPalette);
cmdModal.addEventListener("click", (e) => {
    if (e.target === cmdModal) closeCmdPalette();
});
cmdInput.addEventListener("input", (e) => renderCmdList(e.target.value));
cmdInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && currentCmdItems.length > 0) {
        e.preventDefault();
        closeCmdPalette();
        currentCmdItems[0].run();
    }
});

document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (cmdModal.classList.contains("hidden")) openCmdPalette();
        else closeCmdPalette();
    } else if (e.key === "Escape") {
        closeCmdPalette();
        closeAddTaskModal();
        closeTrackerPromptModal();
    }
});

// ── Sleep, Mood & Energy Tracker (Web) ─────────────────────────────────────
let selectedTrackerDateKey = getTodayKey();
let selectedTrackerMood = "good";
let hasPromptedWebTracker = false;
const demoTrackerLogs = {};

const trackerDatePicker = document.getElementById("trackerDatePicker");
const webNightHours = document.getElementById("webNightHours");
const webNightMinutes = document.getElementById("webNightMinutes");
const webDayHours = document.getElementById("webDayHours");
const webDayMinutes = document.getElementById("webDayMinutes");
const webEnergySlider = document.getElementById("webEnergySlider");
const webEnergyVal = document.getElementById("webEnergyVal");
const webTrackerNote = document.getElementById("webTrackerNote");
const trackerTotalSleepBadge = document.getElementById("trackerTotalSleepBadge");
const webTrackerRecentList = document.getElementById("webTrackerRecentList");

function setTrackerDatePickerValue(key) {
    const d = keyToDate(key) || new Date();
    trackerDatePicker.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    trackerDatePicker.max = new Date().toISOString().split("T")[0];
}
setTrackerDatePickerValue(selectedTrackerDateKey);

function clampInt(val, max) {
    const n = parseInt(val, 10);
    if (Number.isNaN(n) || n < 0) return 0;
    return Math.min(n, max);
}

function updateTrackerSleepBadge() {
    const nTotal = clampInt(webNightHours.value, 24) * 60 + clampInt(webNightMinutes.value, 59);
    const dTotal = clampInt(webDayHours.value, 24) * 60 + clampInt(webDayMinutes.value, 59);
    const tot = nTotal + dTotal;
    trackerTotalSleepBadge.textContent = `Total: ${Math.floor(tot / 60)}h ${tot % 60}m`;
}

[webNightHours, webNightMinutes, webDayHours, webDayMinutes].forEach(el => {
    el.addEventListener("input", updateTrackerSleepBadge);
});

function selectTrackerMood(mood) {
    selectedTrackerMood = mood || "good";
    document.querySelectorAll("[data-mood]").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.mood === selectedTrackerMood);
    });
}

document.querySelectorAll("[data-mood]").forEach(btn => {
    btn.addEventListener("click", () => selectTrackerMood(btn.dataset.mood));
});

webEnergySlider.addEventListener("input", () => {
    webEnergyVal.textContent = `${webEnergySlider.value} / 10`;
});

trackerDatePicker.addEventListener("change", (e) => {
    const val = e.target.value;
    if (!val) return;
    const [yyyy, mm, dd] = val.split("-");
    selectedTrackerDateKey = `${dd}${mm}${yyyy}`;
    loadTrackerLogForDate(selectedTrackerDateKey);
});

document.getElementById("progressSleepMoodCard").addEventListener("click", () => switchTab("tracker"));

function formatMoodBadge(mood) {
    switch ((mood || "").toLowerCase()) {
        case "great": return "😄 Great";
        case "good": return "🙂 Good";
        case "okay": return "😐 Okay";
        case "low": return "😔 Low";
        case "stressed": return "😫 Stress";
        default: return mood || "—";
    }
}

function applyTrackerFormData(data) {
    if (data) {
        const n = Number(data.nightSleepMinutes) || 0;
        const d = Number(data.daySleepMinutes) || 0;
        webNightHours.value = n > 0 ? Math.floor(n / 60) : "";
        webNightMinutes.value = n > 0 ? n % 60 : "";
        webDayHours.value = d > 0 ? Math.floor(d / 60) : "";
        webDayMinutes.value = d > 0 ? d % 60 : "";
        selectTrackerMood(data.mood || "good");
        const energy = Math.max(1, Math.min(10, Number(data.energyLevel) || 7));
        webEnergySlider.value = String(energy);
        webEnergyVal.textContent = `${energy} / 10`;
        webTrackerNote.value = data.note || "";
    } else {
        webNightHours.value = "";
        webNightMinutes.value = "";
        webDayHours.value = "";
        webDayMinutes.value = "";
        selectTrackerMood("good");
        webEnergySlider.value = "7";
        webEnergyVal.textContent = "7 / 10";
        webTrackerNote.value = "";
    }
    updateTrackerSleepBadge();
}

function updateProgressSleepMoodPreview(data) {
    const sleepEl = document.getElementById("progSleepVal");
    const moodEl = document.getElementById("progMoodVal");
    const energyEl = document.getElementById("progEnergyVal");
    const breakdownEl = document.getElementById("progSleepBreakdown");

    if (data) {
        const tot = Number(data.totalSleepMinutes) || 0;
        const n = Number(data.nightSleepMinutes) || 0;
        const d = Number(data.daySleepMinutes) || 0;
        sleepEl.textContent = `${Math.floor(tot / 60)}h ${tot % 60}m`;
        moodEl.textContent = formatMoodBadge(data.mood);
        energyEl.textContent = `${data.energyLevel || 0} / 10`;
        breakdownEl.textContent = `Night ${Math.floor(n / 60)}h ${n % 60}m • Day ${Math.floor(d / 60)}h ${d % 60}m`;
    } else {
        sleepEl.textContent = "—";
        moodEl.textContent = "—";
        energyEl.textContent = "—";
        breakdownEl.textContent = "Click to log today's sleep & mood";
    }
}

async function loadTrackerLogForDate(dateKey) {
    selectedTrackerDateKey = dateKey || getTodayKey();
    setTrackerDatePickerValue(selectedTrackerDateKey);

    if (isDemoMode) {
        const data = demoTrackerLogs[selectedTrackerDateKey] || null;
        applyTrackerFormData(data);
        if (selectedTrackerDateKey === getTodayKey()) updateProgressSleepMoodPreview(data);
        return;
    }
    if (!currentUser) return;

    try {
        const snap = await getDoc(doc(db, "users", currentUser.uid, "sleepMoodLogs", selectedTrackerDateKey));
        const data = snap.exists() ? snap.data() : null;
        applyTrackerFormData(data);
        if (selectedTrackerDateKey === getTodayKey()) updateProgressSleepMoodPreview(data);
    } catch (err) {
        console.warn("Failed loading sleepMoodLog:", err);
    }
}

async function loadRecentTrackerLogs() {
    let logs = [];
    if (isDemoMode) {
        logs = Object.values(demoTrackerLogs).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    } else if (currentUser) {
        try {
            const q = query(
                collection(db, "users", currentUser.uid, "sleepMoodLogs"),
                orderBy("updatedAt", "desc"),
                limit(7)
            );
            const snap = await getDocs(q);
            snap.forEach(d => logs.push(d.data()));
        } catch (err) {
            console.warn("Failed loading recent tracker logs:", err);
        }
    }

    webTrackerRecentList.innerHTML = "";
    if (!logs.length) {
        webTrackerRecentList.innerHTML = `<p class="empty-state">No sleep &amp; mood logs yet.</p>`;
        return;
    }

    logs.forEach(log => {
        const tot = Number(log.totalSleepMinutes) || 0;
        const n = Number(log.nightSleepMinutes) || 0;
        const d = Number(log.daySleepMinutes) || 0;
        const row = document.createElement("div");
        row.className = "person-row";
        row.style.cursor = "pointer";
        row.innerHTML = `
            <div>
                <div class="person-name">${escapeHtml(formatKeyForDisplay(log.dateKey))} • ${Math.floor(tot / 60)}h ${tot % 60}m</div>
                <div class="person-sub">Night ${Math.floor(n / 60)}h ${n % 60}m • Day ${Math.floor(d / 60)}h ${d % 60}m • ${escapeHtml(formatMoodBadge(log.mood))}</div>
            </div>
            <span class="count-pill">${Number(log.energyLevel) || 0}/10</span>
        `;
        row.addEventListener("click", () => loadTrackerLogForDate(log.dateKey));
        webTrackerRecentList.appendChild(row);
    });
}

document.getElementById("trackerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nightSleepMinutes = clampInt(webNightHours.value, 24) * 60 + clampInt(webNightMinutes.value, 59);
    const daySleepMinutes = clampInt(webDayHours.value, 24) * 60 + clampInt(webDayMinutes.value, 59);
    const totalSleepMinutes = nightSleepMinutes + daySleepMinutes;

    if (totalSleepMinutes <= 0) {
        showToast("Please enter your sleep duration");
        return;
    }

    const payload = {
        dateKey: selectedTrackerDateKey,
        nightSleepMinutes,
        daySleepMinutes,
        totalSleepMinutes,
        mood: selectedTrackerMood,
        energyLevel: Number(webEnergySlider.value) || 7,
        note: webTrackerNote.value.trim(),
        updatedAt: Date.now()
    };

    if (isDemoMode) {
        demoTrackerLogs[selectedTrackerDateKey] = payload;
        if (selectedTrackerDateKey === getTodayKey()) updateProgressSleepMoodPreview(payload);
        loadRecentTrackerLogs();
        showToast("Sleep & Mood log saved (Demo)");
        return;
    }
    if (!currentUser) return;

    try {
        await setDoc(doc(db, "users", currentUser.uid, "sleepMoodLogs", selectedTrackerDateKey), payload, { merge: true });
        if (selectedTrackerDateKey === getTodayKey()) updateProgressSleepMoodPreview(payload);
        loadRecentTrackerLogs();
        showToast("Sleep & Mood log saved!");
    } catch (err) {
        showToast("Failed to save log");
    }
});

function initTrackerForUser() {
    selectedTrackerDateKey = getTodayKey();
    loadTrackerLogForDate(selectedTrackerDateKey);
    loadRecentTrackerLogs();
    checkAndPromptWebTracker();
}

const trackerPromptModal = document.getElementById("trackerPromptModal");
function closeTrackerPromptModal() {
    trackerPromptModal.classList.add("hidden");
}
document.getElementById("btnCloseTrackerPrompt").addEventListener("click", closeTrackerPromptModal);
document.getElementById("btnSkipTrackerPrompt").addEventListener("click", closeTrackerPromptModal);
document.getElementById("btnGoTrackerPrompt").addEventListener("click", () => {
    closeTrackerPromptModal();
    switchTab("tracker");
});
trackerPromptModal.addEventListener("click", (e) => {
    if (e.target === trackerPromptModal) closeTrackerPromptModal();
});

async function checkAndPromptWebTracker() {
    if (hasPromptedWebTracker || isDemoMode || !currentUser) return;
    try {
        const snap = await getDoc(doc(db, "users", currentUser.uid, "sleepMoodLogs", getTodayKey()));
        if (!snap.exists() && !hasPromptedWebTracker) {
            hasPromptedWebTracker = true;
            trackerPromptModal.classList.remove("hidden");
        }
    } catch (err) {
        console.warn("Failed checking daily tracker log:", err);
    }
}

function initTrackerDemo() {
    selectedTrackerDateKey = getTodayKey();
    demoTrackerLogs[selectedTrackerDateKey] = {
        dateKey: selectedTrackerDateKey,
        nightSleepMinutes: 450,
        daySleepMinutes: 30,
        totalSleepMinutes: 480,
        mood: "good",
        energyLevel: 8,
        note: "Slept well and woke up refreshed",
        updatedAt: Date.now()
    };
    loadTrackerLogForDate(selectedTrackerDateKey);
    loadRecentTrackerLogs();
}

// ── Monthly Habit Tracker (Firebase + routineInfo + sleepMoodLogs) ─────────
const HT_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const HT_DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const HT_DEFAULT_HABITS = [
    "Wake up at 06:00 ⏰",
    "Day Planning 🗓️",
    "Reading / Learning 📖",
    "Meditation 🧘",
    "No Junk Food 🚫"
];
const MOOD_NUM_TO_STR = { "1": "stressed", "2": "low", "3": "okay", "4": "good", "5": "great" };
const MOOD_STR_TO_NUM = { stressed: "1", low: "2", okay: "3", good: "4", great: "5" };

const htNow = new Date();
let htState = {
    year: htNow.getFullYear(),
    month: htNow.getMonth(),
    habits: HT_DEFAULT_HABITS.slice(),
    checksByMonth: {} // { "2026-11": { "0_1": 1, ... } }
};
let htMonthWellness = {}; // { dayNum: { moodNum, nightHrs, dayHrs } }
let htSaveTimer = null;

function htMonthKey(y = htState.year, m = htState.month) {
    return `${y}-${m}`;
}

function htGetChecks(y = htState.year, m = htState.month) {
    const k = htMonthKey(y, m);
    if (!htState.checksByMonth[k]) htState.checksByMonth[k] = {};
    return htState.checksByMonth[k];
}

function htDateKeyForDay(dayNum) {
    const dd = String(dayNum).padStart(2, "0");
    const mm = String(htState.month + 1).padStart(2, "0");
    return `${dd}${mm}${htState.year}`;
}

function htPct(a, b) {
    return b ? Math.round((a / b) * 100) : 0;
}

function htSaveLocalAndQueueFirestore() {
    const cacheKey = `doai_habits_${currentUser ? currentUser.uid : "demo"}`;
    try {
        localStorage.setItem(cacheKey, JSON.stringify(htState));
    } catch { }
    if (htSaveTimer) clearTimeout(htSaveTimer);
    htSaveTimer = setTimeout(pushHabitTrackerToFirestore, 500);
}

async function pushHabitTrackerToFirestore() {
    if (isDemoMode || !currentUser) return;
    const mk = htMonthKey();
    try {
        await setDoc(doc(db, "users", currentUser.uid, "habitTracker", "config"), {
            habits: htState.habits,
            updatedAt: Date.now()
        }, { merge: true });

        await setDoc(doc(db, "users", currentUser.uid, "habitTracker", mk), {
            c: htGetChecks(),
            updatedAt: Date.now()
        }, { merge: true });
    } catch (err) {
        console.warn("Failed syncing habitTracker:", err);
    }
}

async function importRoutineInfoTasks(uid) {
    try {
        const snap = await getDoc(doc(db, "users", uid, "details", "routineInfo"));
        if (!snap.exists()) return false;
        const data = snap.data();
        const tasksArr = data?.routineInfo?.tasks || data?.tasks;
        if (!Array.isArray(tasksArr)) return false;

        let added = false;
        const existingLower = new Set(htState.habits.map(h => h.trim().toLowerCase()));

        tasksArr.forEach(obj => {
            if (!obj || typeof obj !== "object") return;
            Object.entries(obj).forEach(([name, duration]) => {
                const cleanName = String(name || "").trim();
                const cleanDur = String(duration || "").trim();
                if (!cleanName) return;
                const formatted = cleanDur ? `${cleanName}(${cleanDur})` : cleanName;
                if (!existingLower.has(formatted.toLowerCase())) {
                    htState.habits.push(formatted);
                    existingLower.add(formatted.toLowerCase());
                    added = true;
                }
            });
        });

        return added;
    } catch (err) {
        console.warn("Failed reading details/routineInfo:", err);
        return false;
    }
}

async function loadHabitTrackerMonthWellness() {
    const y = htState.year;
    const m = htState.month;
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    htMonthWellness = {};

    if (isDemoMode) {
        for (let i = 1; i <= daysInMonth; i++) {
            const dk = htDateKeyForDay(i);
            const log = demoTrackerLogs[dk];
            if (log) {
                htMonthWellness[i] = {
                    moodNum: MOOD_STR_TO_NUM[(log.mood || "").toLowerCase()] || "",
                    nightHrs: log.nightSleepMinutes ? Number((log.nightSleepMinutes / 60).toFixed(1)) : "",
                    dayHrs: log.daySleepMinutes !== undefined ? Number((log.daySleepMinutes / 60).toFixed(1)) : ""
                };
            }
        }
        return;
    }

    if (!currentUser) return;
    const promises = [];
    for (let i = 1; i <= daysInMonth; i++) {
        const dk = htDateKeyForDay(i);
        promises.push(
            getDoc(doc(db, "users", currentUser.uid, "sleepMoodLogs", dk))
                .then(s => ({ day: i, snap: s }))
                .catch(() => null)
        );
    }

    const res = await Promise.all(promises);
    res.forEach(entry => {
        if (!entry || !entry.snap || !entry.snap.exists()) return;
        const d = entry.snap.data();
        htMonthWellness[entry.day] = {
            moodNum: MOOD_STR_TO_NUM[(d.mood || "").toLowerCase()] || "",
            nightHrs: d.nightSleepMinutes ? Number((d.nightSleepMinutes / 60).toFixed(1)) : "",
            dayHrs: d.daySleepMinutes !== undefined ? Number((d.daySleepMinutes / 60).toFixed(1)) : ""
        };
    });
    renderHabitTracker();
}

async function saveWellnessFromHabitTracker(dayNum, field, rawVal) {
    const dk = htDateKeyForDay(dayNum);
    const cur = htMonthWellness[dayNum] || { moodNum: "", nightHrs: "", dayHrs: "" };
    cur[field] = rawVal;
    htMonthWellness[dayNum] = cur;

    const nightSleepMinutes = cur.nightHrs !== "" ? Math.round(Number(cur.nightHrs) * 60) : 0;
    const daySleepMinutes = cur.dayHrs !== "" ? Math.round(Number(cur.dayHrs) * 60) : 0;
    const moodStr = MOOD_NUM_TO_STR[String(cur.moodNum)] || "good";

    const payload = {
        dateKey: dk,
        nightSleepMinutes,
        daySleepMinutes,
        totalSleepMinutes: nightSleepMinutes + daySleepMinutes,
        mood: moodStr,
        updatedAt: Date.now()
    };

    if (isDemoMode) {
        demoTrackerLogs[dk] = { ...(demoTrackerLogs[dk] || { energyLevel: 7 }), ...payload };
        if (dk === getTodayKey()) updateProgressSleepMoodPreview(demoTrackerLogs[dk]);
        renderHabitTracker();
        return;
    }
    if (!currentUser) return;

    try {
        await setDoc(doc(db, "users", currentUser.uid, "sleepMoodLogs", dk), payload, { merge: true });
        if (dk === getTodayKey()) updateProgressSleepMoodPreview(payload);
        renderHabitTracker();
        showToast("Wellness synced!");
    } catch (err) {
        showToast("Failed saving wellness log");
    }
}



async function initHabitTrackerForUser(uid) {
    try {
        const cached = localStorage.getItem(`doai_habits_${uid}`);
        if (cached) {
            htState = { ...htState, ...JSON.parse(cached) };
        }
    } catch { }

    try {
        const cfgSnap = await getDoc(doc(db, "users", uid, "habitTracker", "config"));
        if (cfgSnap.exists() && Array.isArray(cfgSnap.data()?.habits)) {
            htState.habits = cfgSnap.data().habits;
        }
        const mk = htMonthKey();
        const mSnap = await getDoc(doc(db, "users", uid, "habitTracker", mk));
        if (mSnap.exists() && mSnap.data()?.c) {
            htState.checksByMonth[mk] = mSnap.data().c;
        }
    } catch (err) {
        console.warn("Failed loading habitTracker:", err);
    }

    const imported = await importRoutineInfoTasks(uid);
    if (imported) {
        htSaveLocalAndQueueFirestore();
    }
    await loadHabitTrackerMonthWellness();
    renderHabitTracker();
}

function initHabitTrackerDemo() {
    // Also demonstrate routineInfo tasks format in Demo Mode
    const demoRoutineTasks = [{ workTime: "8hr", studyTime: "2hr", gym: "1hr" }];
    const existingLower = new Set(htState.habits.map(h => h.trim().toLowerCase()));
    demoRoutineTasks.forEach(obj => {
        Object.entries(obj).forEach(([k, v]) => {
            const label = `${k}(${v})`;
            if (!existingLower.has(label.toLowerCase())) {
                htState.habits.push(label);
                existingLower.add(label.toLowerCase());
            }
        });
    });
    loadHabitTrackerMonthWellness();
    renderHabitTracker();
}

function renderHabitTracker() {
    const root = document.getElementById("habitTrackerRoot");
    if (!root) return;

    const y = htState.year;
    const m = htState.month;
    const n = new Date(y, m + 1, 0).getDate();
    const checks = htGetChecks(y, m);
    const act = htState.habits.map((h, i) => (h.trim() ? i : -1)).filter(i => i >= 0);
    const A = act.length;

    const dayChecks = [];
    for (let i = 1; i <= n; i++) {
        dayChecks.push(act.filter(h => checks[`${h}_${i}`] === 1).length);
    }
    const dayPct = dayChecks.map(c => htPct(c, A));
    const weeks = Math.ceil(n / 7);
    const wk = [];
    for (let w = 0; w < weeks; w++) {
        const a = w * 7;
        const b = Math.min(n, a + 7);
        let s = 0;
        for (let i = a; i < b; i++) s += dayChecks[i];
        wk.push(htPct(s, A * (b - a)));
    }

    const total = A * n;
    const done = dayChecks.reduce((a, b) => a + b, 0);
    const overall = htPct(done, total);
    const per = htState.habits.map((_, i) => {
        let c = 0;
        for (let j = 1; j <= n; j++) if (checks[`${i}_${j}`] === 1) c++;
        return c;
    });

    const topBarPath = (x, yy, w, h, r) => {
        if (h <= 0) return "";
        const rr = Math.min(r, w / 2, h);
        return `M${x},${yy + h} L${x},${yy + rr} Q${x},${yy} ${x + rr},${yy} L${x + w - rr},${yy} Q${x + w},${yy} ${x + w},${yy + rr} L${x + w},${yy + h} Z`;
    };

    const dStep = 16, dW = n * dStep, dTop = 8, dBase = 104, dPlot = dBase - dTop;
    const dGrid = [0, 25, 50, 75, 100].map(g => {
        const gy = dBase - (g / 100) * dPlot;
        return `<line x1="0" y1="${gy}" x2="${dW}" y2="${gy}" stroke="${g === 0 ? "var(--muted)" : "var(--border)"}" stroke-width="${g === 0 ? "1.2" : "0.8"}"/>`;
    }).join("");
    const dBars = dayPct.map((p, i) => {
        const h = (p / 100) * dPlot;
        const x = i * dStep + 3;
        const w = dStep - 6;
        const yy = dBase - h;
        const lbl = HT_DAYS[new Date(y, m, i + 1).getDay()];
        const cx = i * dStep + dStep / 2;
        return `${h > 0 ? `<path d="${topBarPath(x, yy, w, h, 2.5)}" fill="var(--ink)"><title>Day ${i + 1}: ${p}%</title></path>` : ""}<text x="${cx}" y="116" font-size="8.5" font-weight="600" fill="var(--muted)" text-anchor="end" transform="rotate(-45 ${cx} 116)">${lbl}</text>`;
    }).join("");
    const dailySvg = `<div style="padding:8px 10px 4px"><svg viewBox="0 0 ${dW} 132" style="width:100%;height:155px">${dGrid}${dBars}</svg></div>`;

    const wLeft = 34, wStep = 58, wW = wLeft + weeks * wStep + 8, wTop = 10, wBase = 106, wPlot = wBase - wTop;
    const wGrid = [0, 25, 50, 75, 100].map(g => {
        const gy = wBase - (g / 100) * wPlot;
        return `<text x="${wLeft - 6}" y="${gy + 3}" font-size="9.5" fill="var(--muted)" text-anchor="end">${g}%</text><line x1="${wLeft}" y1="${gy}" x2="${wW}" y2="${gy}" stroke="${g === 0 ? "var(--muted)" : "var(--border)"}" stroke-width="${g === 0 ? "1.2" : "0.8"}"/>`;
    }).join("");
    const wBars = wk.map((p, i) => {
        const h = (p / 100) * wPlot;
        const x = wLeft + i * wStep + 10;
        const w = wStep - 20;
        const yy = wBase - h;
        const cx = x + w / 2;
        return `${h > 0 ? `<path d="${topBarPath(x, yy, w, h, 3.5)}" fill="var(--ink)"><title>Week ${i + 1} · ${p}%</title></path>` : ""}<text x="${cx}" y="122" font-size="10" font-weight="600" fill="var(--muted)" text-anchor="middle">Wk ${i + 1}</text>`;
    }).join("");
    const weeklySvg = `<div style="padding:8px 10px 4px"><svg viewBox="0 0 ${wW} 132" style="width:100%;height:155px">${wGrid}${wBars}</svg></div>`;

    const C = 2 * Math.PI * 40;
    const donutSvg = `<svg viewBox="0 0 100 100" style="width:140px;height:140px;margin:6px auto"><circle cx="50" cy="50" r="40" fill="none" stroke="var(--surface-muted)" stroke-width="14"/><circle cx="50" cy="50" r="40" fill="none" stroke="var(--ink)" stroke-width="14" stroke-dasharray="${(C * overall) / 100} ${C}" transform="rotate(-90 50 50)"/><text x="50" y="55" text-anchor="middle" font-size="16" font-weight="800" fill="var(--ink)">${overall}%</text></svg>`;

    let head1 = `<tr><th rowspan="2">My Habits</th>`;
    let head2 = `<tr>`;
    for (let w = 0; w < weeks; w++) {
        const cnt = Math.min(7, n - w * 7);
        head1 += `<th colspan="${cnt}" class="ht-w">Week ${w + 1}</th>`;
    }
    for (let i = 1; i <= n; i++) {
        head2 += `<th class="${(i - 1) % 7 === 0 ? "ht-w" : ""}">${HT_DAYS[new Date(y, m, i).getDay()]}<br>${i}</th>`;
    }
    head1 += `<th colspan="5">Analysis</th></tr>`;
    head2 += `<th>Goal</th><th>Done</th><th>Left</th><th>Progress</th><th>%</th></tr>`;

    let rows = "";
    const todayZero = new Date(htNow.getFullYear(), htNow.getMonth(), htNow.getDate()).getTime();
    htState.habits.forEach((h, i) => {
        rows += `<tr><td class="ht-nm"><div class="ht-nm-wrap"><input type="text" data-ht-name="${i}" value="${escapeHtml(h)}" placeholder="Edit habit"><button type="button" class="ht-del-btn" data-ht-del="${i}" title="Remove habit">×</button></div></td>`;
        for (let j = 1; j <= n; j++) {
            const cellTime = new Date(y, m, j).getTime();
            const isPast = cellTime < todayZero;
            const isFuture = cellTime > todayZero;
            let v = checks[`${i}_${j}`];
            if (isFuture) {
                v = 0;
            } else if (isPast && !v) {
                v = 2; // Previous left tasks automatically show a cross
            }
            const cls = isFuture ? " future" : (v === 1 ? " on" : v === 2 ? " cross" : "");
            rows += `<td class="ht-c ${(j - 1) % 7 === 0 ? "ht-w" : ""}"><span class="box ht-box${cls}" role="checkbox" tabindex="${isFuture ? -1 : 0}" data-ht-i="${i}" data-ht-j="${j}"></span></td>`;
        }
        const p = htPct(per[i], n);
        rows += h.trim()
            ? `<td class="ht-a">${n}</td><td class="ht-a">${per[i]}</td><td class="ht-a">${n - per[i]}</td><td class="ht-p"><div class="ht-pb"><i style="width:${p}%"></i></div></td><td class="ht-a">${p}%</td></tr>`
            : `<td class="ht-a"></td><td class="ht-a"></td><td class="ht-a"></td><td class="ht-p"></td><td class="ht-a"></td></tr>`;
    });

    const top = act.map(i => [htState.habits[i], per[i]]).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const top10Html = top.length
        ? top.map((t, i) => `<div class="ht-top10-row"><span>${i + 1}</span><span>${escapeHtml(t[0])}</span><span>${htPct(t[1], n)}%</span></div>`).join("")
        : `<p class="empty-state">Tick habits to rank them</p>`;

    const opt = (arr, v) => `<option value="">–</option>` + arr.map(x => `<option${String(v) === String(x) ? " selected" : ""}>${x}</option>`).join("");
    const nightVals = [3, 4, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10, 11, 12];
    const dayVals = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6];
    let moodRow = `<b>Mood (1–5)</b>`;
    let nightRow = `<b>Night Sleep</b>`;
    let dayRow = `<b>Day Sleep</b>`;
    for (let i = 1; i <= n; i++) {
        const wObj = htMonthWellness[i] || {};
        moodRow += `<select data-ht-well="moodNum" data-ht-day="${i}">${opt([1, 2, 3, 4, 5], wObj.moodNum ?? "")}</select>`;
        nightRow += `<select data-ht-well="nightHrs" data-ht-day="${i}">${opt(nightVals, wObj.nightHrs ?? "")}</select>`;
        dayRow += `<select data-ht-well="dayHrs" data-ht-day="${i}">${opt(dayVals, wObj.dayHrs ?? "")}</select>`;
    }

    const pts = (field, max) => Object.keys(htMonthWellness)
        .filter(k => htMonthWellness[k][field] !== "" && htMonthWellness[k][field] !== undefined && Number(k) <= n)
        .sort((a, b) => Number(a) - Number(b))
        .map(k => `${(Number(k) - 0.5) * 20},${90 - (Number(htMonthWellness[k][field]) / max) * 80}`);

    const mp = pts("moodNum", 5);
    const nsp = pts("nightHrs", 12);
    const dsp = pts("dayHrs", 12);

    const wellSvg = `<svg viewBox="0 0 ${n * 20} 100" preserveAspectRatio="none" style="width:100%;height:115px"><polyline fill="none" stroke="var(--green)" stroke-width="2.5" vector-effect="non-scaling-stroke" points="${mp.join(" ")}"/><polyline fill="none" stroke="var(--ink)" stroke-width="2.5" vector-effect="non-scaling-stroke" points="${nsp.join(" ")}"/><polyline fill="none" stroke="#3b82f6" stroke-width="2.5" stroke-dasharray="5,3" vector-effect="non-scaling-stroke" points="${dsp.join(" ")}"/></svg><div style="font-size:11.5px;margin-top:4px;"><span style="color:var(--green)">●</span> Mood (1–5) &nbsp; <b>—</b> Night Sleep (hrs) &nbsp; <span style="color:#3b82f6">---</span> Day Sleep (hrs)</div>`;

    const mOpts = HT_MONTHS.map((x, i) => `<option value="${i}"${i === m ? " selected" : ""}>${x}</option>`).join("");

    root.innerHTML = `
        <div class="habit-top-grid">
            <div class="ht-panel">
                <div class="ht-hd ht-title-box">HABIT TRACKER<small>– ${HT_MONTHS[m]} ${y} –</small></div>
                <div class="ht-settings-grid">
                    <b>Year</b><input type="number" id="htYear" class="input" value="${y}" style="padding:6px 8px;font-size:12.5px;" />
                    <b>Month</b><select id="htMonth" class="input" style="padding:6px 8px;font-size:12.5px;">${mOpts}</select>
                </div>
            </div>
            <div class="ht-panel"><div class="ht-hd">Daily Progress</div>${dailySvg}</div>
            <div class="ht-panel"><div class="ht-hd">Weekly Progress</div>${weeklySvg}</div>
            <div class="ht-overall-wrap">
                <div class="ht-stats-col">
                    <div class="ht-stat"><b>Total</b><span>${total}</span></div>
                    <div class="ht-stat"><b>Done</b><span>${done}</span></div>
                    <div class="ht-stat"><b>Left</b><span>${total - done}</span></div>
                </div>
                <div class="ht-panel" style="display:flex;flex-direction:column;">
                    <div class="ht-hd">Overall</div>
                    <div style="flex:1;display:flex;align-items:center;justify-content:center;">${donutSvg}</div>
                </div>
            </div>
        </div>

        <div class="ht-scroll"><table class="ht-table">${head1}${head2}${rows}</table></div>

        <div class="ht-add-row">
            <input type="text" id="htNewHabitInput" class="input" placeholder="New habit name..." style="max-width:300px;" />
            <button type="button" id="htAddHabitBtn" class="btn btn-primary" style="padding:10px 16px;">+ Add Habit</button>
            <button type="button" id="htImportRoutineBtn" class="btn btn-secondary" style="padding:10px 14px;">↻ Sync Routine Tasks</button>
        </div>

        <div class="ht-lower-grid">
            <div class="ht-panel" style="overflow-x:auto;">
                <div class="ht-hd" style="text-align:left;">Overall Wellness (Synced with Sleep &amp; Mood Logs)</div>
                <div class="ht-log-grid">${moodRow}${nightRow}${dayRow}</div>
                <div style="padding:8px 12px;min-width:640px;">${wellSvg}</div>
            </div>
            <div class="ht-panel">
                <div class="ht-hd">TOP 10 HABITS</div>
                ${top10Html}
            </div>
        </div>

        <div class="ht-month-tabs">
            ${HT_MONTHS.map((x, i) => `<button type="button" class="${i === m ? "on" : ""}" data-ht-month="${i}">${x}</button>`).join("")}
        </div>
    `;

    // Bind events
    root.querySelectorAll(".ht-box").forEach(box => {
        box.addEventListener("click", () => htToggleBox(box.dataset.htI, box.dataset.htJ));
    });
    root.querySelectorAll("[data-ht-del]").forEach(btn => {
        btn.addEventListener("click", () => htDeleteHabit(Number(btn.dataset.htDel)));
    });
    root.querySelectorAll("[data-ht-name]").forEach(inp => {
        inp.addEventListener("change", () => {
            htState.habits[Number(inp.dataset.htName)] = inp.value;
            htSaveLocalAndQueueFirestore();
            renderHabitTracker();
        });
    });
    root.querySelectorAll("[data-ht-month]").forEach(btn => {
        btn.addEventListener("click", async () => {
            htState.month = Number(btn.dataset.htMonth);
            await htSwitchMonthReload();
        });
    });
    root.querySelectorAll("[data-ht-well]").forEach(sel => {
        sel.addEventListener("change", () => {
            saveWellnessFromHabitTracker(Number(sel.dataset.htDay), sel.dataset.htWell, sel.value);
        });
    });

    document.getElementById("htMonth").addEventListener("change", async (e) => {
        htState.month = Number(e.target.value);
        await htSwitchMonthReload();
    });
    document.getElementById("htYear").addEventListener("change", async (e) => {
        const v = parseInt(e.target.value, 10);
        if (v > 1900 && v < 2200) {
            htState.year = v;
            await htSwitchMonthReload();
        }
    });
    document.getElementById("htAddHabitBtn").addEventListener("click", htAddHabit);
    document.getElementById("htNewHabitInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            htAddHabit();
        }
    });
    document.getElementById("htImportRoutineBtn").addEventListener("click", async () => {
        if (isDemoMode) {
            initHabitTrackerDemo();
            showToast("Synced routineInfo tasks (Demo)");
            return;
        }
        if (!currentUser) return;
        const added = await importRoutineInfoTasks(currentUser.uid);
        if (added) {
            htSaveLocalAndQueueFirestore();
            renderHabitTracker();
            showToast("Imported tasks from routineInfo!");
        } else {
            showToast("All routineInfo tasks already added");
        }
    });
}

async function htSwitchMonthReload() {
    if (!isDemoMode && currentUser) {
        const mk = htMonthKey();
        if (!htState.checksByMonth[mk]) {
            try {
                const mSnap = await getDoc(doc(db, "users", currentUser.uid, "habitTracker", mk));
                if (mSnap.exists() && mSnap.data()?.c) {
                    htState.checksByMonth[mk] = mSnap.data().c;
                }
            } catch { }
        }
    }
    await loadHabitTrackerMonthWellness();
    renderHabitTracker();
}

function htToggleBox(i, j) {
    const dayNum = Number(j);
    const cellTime = new Date(htState.year, htState.month, dayNum).getTime();
    const todayZero = new Date(htNow.getFullYear(), htNow.getMonth(), htNow.getDate()).getTime();
    if (cellTime > todayZero) {
        showToast("Future days cannot be marked");
        return;
    }

    const checks = htGetChecks();
    const k = `${i}_${j}`;
    const v = checks[k];

    if (cellTime < todayZero) {
        // Past day: toggle between Done (1) and Cross (2)
        checks[k] = (v === 1) ? 2 : 1;
    } else {
        // Today: cycle 0 -> 1 (Done) -> 2 (Cross) -> 0
        if (!v) checks[k] = 1;
        else if (v === 1) checks[k] = 2;
        else delete checks[k];
    }
    htSaveLocalAndQueueFirestore();
    renderHabitTracker();
}

function htAddHabit() {
    const inp = document.getElementById("htNewHabitInput");
    if (!inp) return;
    const v = inp.value.trim();
    if (!v) return;
    htState.habits.push(v);
    htSaveLocalAndQueueFirestore();
    renderHabitTracker();
}

function htDeleteHabit(idx) {
    htState.habits.splice(idx, 1);
    Object.keys(htState.checksByMonth).forEach(mk => {
        const c = htState.checksByMonth[mk];
        if (!c) return;
        const nc = {};
        Object.keys(c).forEach(k => {
            const [hiStr, dayStr] = k.split("_");
            const hi = Number(hiStr);
            if (hi < idx) nc[k] = c[k];
            else if (hi > idx) nc[`${hi - 1}_${dayStr}`] = c[k];
        });
        htState.checksByMonth[mk] = nc;
    });
    htSaveLocalAndQueueFirestore();
    renderHabitTracker();
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
