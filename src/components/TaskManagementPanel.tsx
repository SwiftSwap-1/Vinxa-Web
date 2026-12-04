import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  Kanban,
  List,
  ListChecks,
  Plus,
  Quote,
  Search,
  Trash2,
  User,
} from "lucide-react";
import type {
  MeetingRecord,
  TaskPriority,
  TaskWorkflowStatus,
} from "../types/meeting";
import {
  flattenWorkspaceTasks,
  type WorkspaceTaskItem,
} from "../utils/taskUtils";

interface TaskManagementPanelProps {
  meetings: MeetingRecord[];
  initialMeetingFilter?: string;
  onUpdateTaskStatus: (
    meetingId: string,
    taskId: string,
    status: TaskWorkflowStatus
  ) => void;
  onUpdateTaskPriority: (
    meetingId: string,
    taskId: string,
    priority: TaskPriority
  ) => void;
  onDeleteTask: (meetingId: string, taskId: string) => void;
  onCreateTask: (
    meetingId: string,
    input: {
      task: string;
      assignee: string;
      deadline: string;
      priority: TaskPriority;
    }
  ) => void;
  onOpenMeeting: (meeting: MeetingRecord) => void;
}

const PRIORITY_BADGE: Record<
  TaskPriority,
  { label: string; classes: string }
> = {
  high: {
    label: "High",
    classes:
      "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  },
  medium: {
    label: "Medium",
    classes:
      "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
  },
  low: {
    label: "Low",
    classes:
      "border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-400",
  },
};

const STATUS_META: Record<
  TaskWorkflowStatus,
  { label: string; classes: string }
> = {
  todo: {
    label: "To Do",
    classes:
      "border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300",
  },
  in_progress: {
    label: "In Progress",
    classes:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  done: {
    label: "Done",
    classes:
      "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
};

export const TaskManagementPanel: React.FC<TaskManagementPanelProps> = ({
  meetings,
  initialMeetingFilter = "all",
  onUpdateTaskStatus,
  onUpdateTaskPriority,
  onDeleteTask,
  onCreateTask,
  onOpenMeeting,
}) => {
  const [viewMode, setViewMode] = useState<"list" | "board">("list");
  const [statusFilter, setStatusFilter] = useState<
    "all" | TaskWorkflowStatus | "uncertain"
  >("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | TaskPriority>(
    "all"
  );
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [meetingFilter, setMeetingFilter] = useState<string>(
    initialMeetingFilter
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [showNewForm, setShowNewForm] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskAssignee, setNewTaskAssignee] = useState("");
  const [newTaskDeadline, setNewTaskDeadline] = useState("");
  const [newTaskPriority, setNewTaskPriority] =
    useState<TaskPriority>("medium");
  const [newTaskMeetingId, setNewTaskMeetingId] = useState<string>(
    meetings[0]?.id || ""
  );

  const allTasks = useMemo(() => flattenWorkspaceTasks(meetings), [meetings]);

  const counts = useMemo(() => {
    let todo = 0;
    let inProgress = 0;
    let done = 0;
    let high = 0;
    let uncertain = 0;
    for (const t of allTasks) {
      if (t.effectiveStatus === "done") done += 1;
      else if (t.effectiveStatus === "in_progress") inProgress += 1;
      else todo += 1;
      if (t.effectivePriority === "high" && t.effectiveStatus !== "done") {
        high += 1;
      }
      if (t.uncertain && t.effectiveStatus !== "done") {
        uncertain += 1;
      }
    }
    return {
      total: allTasks.length,
      todo,
      inProgress,
      done,
      high,
      uncertain,
    };
  }, [allTasks]);

  const assignees = useMemo(() => {
    const set = new Set<string>();
    for (const t of allTasks) {
      if (t.assignee?.trim()) set.add(t.assignee.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allTasks]);

  const meetingsWithTasks = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of allTasks) {
      if (!map.has(t.meetingId)) {
        map.set(t.meetingId, t.meetingTitle);
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [allTasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTasks.filter((t) => {
      if (statusFilter === "uncertain") {
        if (!t.uncertain || t.effectiveStatus === "done") return false;
      } else if (statusFilter !== "all") {
        if (t.effectiveStatus !== statusFilter) return false;
      }
      if (priorityFilter !== "all" && t.effectivePriority !== priorityFilter) {
        return false;
      }
      if (assigneeFilter !== "all" && t.assignee !== assigneeFilter) {
        return false;
      }
      if (meetingFilter !== "all" && t.meetingId !== meetingFilter) {
        return false;
      }
      if (q) {
        const hay = `${t.task} ${t.assignee} ${t.assignedBy || ""} ${
          t.meetingTitle
        } ${t.sourceQuote || ""} ${t.deadline}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    allTasks,
    statusFilter,
    priorityFilter,
    assigneeFilter,
    meetingFilter,
    searchQuery,
  ]);

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetMeetingId =
      newTaskMeetingId ||
      (meetingFilter !== "all" ? meetingFilter : meetings[0]?.id || "");
    if (!newTaskTitle.trim() || !targetMeetingId) return;
    onCreateTask(targetMeetingId, {
      task: newTaskTitle.trim(),
      assignee: newTaskAssignee.trim() || "Unassigned (not specified)",
      deadline: newTaskDeadline.trim() || "Not specified",
      priority: newTaskPriority,
    });
    setNewTaskTitle("");
    setNewTaskAssignee("");
    setNewTaskDeadline("");
    setNewTaskPriority("medium");
    setShowNewForm(false);
  };

  const openSourceMeeting = (task: WorkspaceTaskItem) => {
    const found = meetings.find((m) => m.id === task.meetingId);
    if (found) onOpenMeeting(found);
  };

  const renderTaskCard = (act: WorkspaceTaskItem, compact = false) => {
    const prio = PRIORITY_BADGE[act.effectivePriority];
    const st = STATUS_META[act.effectiveStatus];
    const isDone = act.effectiveStatus === "done";

    return (
      <div
        key={`${act.meetingId}-${act.id}`}
        className={`${
          compact
            ? "p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-2.5"
            : "px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40 transition-colors"
        }`}
      >
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <input
            type="checkbox"
            checked={isDone}
            aria-label={`Mark "${act.task}" complete`}
            onChange={() =>
              onUpdateTaskStatus(
                act.meetingId,
                act.id,
                isDone ? "todo" : "done"
              )
            }
            className="mt-1 h-4 w-4 rounded border-zinc-300 dark:border-zinc-700 text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
          />

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p
                className={`text-sm font-medium leading-snug ${
                  isDone
                    ? "line-through text-zinc-400 dark:text-zinc-500"
                    : "text-zinc-900 dark:text-zinc-100"
                }`}
              >
                {act.task}
              </p>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${prio.classes}`}
              >
                {prio.label}
              </span>
              {act.uncertain && !isDone && (
                <span className="px-1.5 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-[10px] font-medium text-amber-600 dark:text-amber-400 flex items-center gap-1">
                  <AlertCircle className="w-2.5 h-2.5" />
                  <span>Needs confirmation</span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="inline-flex items-center gap-1 text-zinc-700 dark:text-zinc-300 font-medium">
                <User className="w-3 h-3 text-indigo-500" />
                <span>@{act.assignee}</span>
              </span>
              {act.assignedBy && (
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  Assigned by {act.assignedBy}
                </span>
              )}
              <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[11px]">
                <Calendar className="w-3 h-3" />
                <span>{act.deadline}</span>
              </span>
              {!compact && (
                <button
                  type="button"
                  onClick={() => openSourceMeeting(act)}
                  className="inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline truncate max-w-[220px]"
                >
                  <span className="truncate">{act.meetingTitle}</span>
                  <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                </button>
              )}
            </div>

            {act.sourceQuote && (
              <div className="p-2 rounded-md border border-zinc-200/80 dark:border-zinc-800/80 bg-zinc-50 dark:bg-zinc-900/60 text-[11px] text-zinc-600 dark:text-zinc-400 flex items-start gap-1.5">
                <Quote className="w-3 h-3 text-indigo-500 shrink-0 mt-0.5" />
                <span className="italic leading-relaxed">
                  {act.timestamp ? `[${act.timestamp}] ` : ""}
                  &ldquo;{act.sourceQuote}&rdquo;
                </span>
              </div>
            )}
          </div>
        </div>

        <div
          className={`flex items-center gap-1.5 shrink-0 ${
            compact ? "pt-1 border-t border-zinc-100 dark:border-zinc-800/70 justify-between" : ""
          }`}
        >
          <select
            value={act.effectiveStatus}
            aria-label={`Workflow status for ${act.task}`}
            onChange={(e) =>
              onUpdateTaskStatus(
                act.meetingId,
                act.id,
                e.target.value as TaskWorkflowStatus
              )
            }
            className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500 ${st.classes}`}
          >
            <option value="todo">To Do</option>
            <option value="in_progress">In Progress</option>
            <option value="done">Done</option>
          </select>

          <select
            value={act.effectivePriority}
            aria-label={`Priority for ${act.task}`}
            onChange={(e) =>
              onUpdateTaskPriority(
                act.meetingId,
                act.id,
                e.target.value as TaskPriority
              )
            }
            className="px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          {compact ? (
            <button
              type="button"
              onClick={() => openSourceMeeting(act)}
              title={act.meetingTitle}
              className="px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Note
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => onDeleteTask(act.meetingId, act.id)}
            title="Remove task"
            className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ListChecks className="w-4 h-4 text-indigo-500" />
              <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                Task Management
              </h1>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Automatically captures spoken host assignments, directives, owners, and deadlines from meeting transcripts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                  viewMode === "list"
                    ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm"
                    : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>List</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("board")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors ${
                  viewMode === "board"
                    ? "bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm"
                    : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                }`}
              >
                <Kanban className="w-3.5 h-3.5" />
                <span>Board</span>
              </button>
            </div>

            {meetings.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (!newTaskMeetingId && meetings[0]) {
                    setNewTaskMeetingId(meetings[0].id);
                  }
                  setShowNewForm((prev) => !prev);
                }}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Task</span>
              </button>
            )}
          </div>
        </div>

        {/* Metrics KPI Row */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {[
            {
              key: "all" as const,
              label: "Total Captured",
              val: counts.total,
              accent: "text-zinc-900 dark:text-zinc-100",
            },
            {
              key: "todo" as const,
              label: "To Do",
              val: counts.todo,
              accent: "text-indigo-600 dark:text-indigo-400",
            },
            {
              key: "in_progress" as const,
              label: "In Progress",
              val: counts.inProgress,
              accent: "text-amber-600 dark:text-amber-400",
            },
            {
              key: "done" as const,
              label: "Completed",
              val: counts.done,
              accent: "text-emerald-600 dark:text-emerald-400",
            },
            {
              key: "uncertain" as const,
              label: "Needs Confirmation",
              val: counts.uncertain,
              accent: "text-rose-600 dark:text-rose-400",
            },
          ].map((stat) => {
            const active = statusFilter === stat.key;
            return (
              <button
                key={stat.key}
                type="button"
                onClick={() => setStatusFilter(stat.key)}
                className={`p-3 rounded-lg border text-left transition-colors ${
                  active
                    ? "border-indigo-500/60 bg-indigo-500/[0.06]"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
                }`}
              >
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {stat.label}
                </p>
                <p
                  className={`mt-0.5 font-mono tabular-nums text-xl font-semibold ${stat.accent}`}
                >
                  {stat.val}
                </p>
              </button>
            );
          })}
        </div>

        {/* Inline Add Task Form */}
        {showNewForm && meetings.length > 0 && (
          <form
            onSubmit={handleAddSubmit}
            className="p-4 rounded-lg border border-indigo-500/30 bg-indigo-500/[0.04] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end"
          >
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Task Description
              </label>
              <input
                type="text"
                required
                placeholder="e.g., Finalize deployment checklist"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Assignee
              </label>
              <input
                type="text"
                placeholder="Owner name"
                value={newTaskAssignee}
                onChange={(e) => setNewTaskAssignee(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Deadline &amp; Priority
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Friday"
                  value={newTaskDeadline}
                  onChange={(e) => setNewTaskDeadline(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <select
                  value={newTaskPriority}
                  onChange={(e) =>
                    setNewTaskPriority(e.target.value as TaskPriority)
                  }
                  className="px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-700 dark:text-zinc-300"
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={newTaskMeetingId || meetings[0]?.id || ""}
                onChange={(e) => setNewTaskMeetingId(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-zinc-700 dark:text-zinc-300"
              >
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium whitespace-nowrap"
              >
                Save
              </button>
            </div>
          </form>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter tasks by keyword, owner, or transcript quote..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-zinc-400 inline-flex items-center gap-1">
              <Filter className="w-3.5 h-3.5" />
            </span>
            <select
              value={priorityFilter}
              onChange={(e) =>
                setPriorityFilter(e.target.value as "all" | TaskPriority)
              }
              className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-700 dark:text-zinc-300"
            >
              <option value="all">All Priorities</option>
              <option value="high">High Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="low">Low Priority</option>
            </select>

            <select
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-700 dark:text-zinc-300 max-w-[170px]"
            >
              <option value="all">All Assignees</option>
              {assignees.map((a) => (
                <option key={a} value={a}>
                  @{a}
                </option>
              ))}
            </select>

            <select
              value={meetingFilter}
              onChange={(e) => setMeetingFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-700 dark:text-zinc-300 max-w-[190px]"
            >
              <option value="all">All Meetings</option>
              {meetingsWithTasks.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Tasks Body */}
      {filteredTasks.length === 0 ? (
        <div className="p-12 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] text-center space-y-2">
          <CheckCircle2 className="w-7 h-7 text-zinc-400 mx-auto" />
          <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
            {allTasks.length === 0
              ? "No spoken tasks captured yet"
              : "No tasks match your active filters"}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
            {allTasks.length === 0
              ? "When speakers or hosts assign work during a meeting (such as \"You have to finish this by Friday\"), AI automatically creates structured tasks here."
              : "Try clearing the search query or switching status, priority, or assignee filters."}
          </p>
        </div>
      ) : viewMode === "list" ? (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#111114] divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
          {filteredTasks.map((act) => renderTaskCard(act, false))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
          {(
            [
              { key: "todo" as const, title: "To Do", icon: Clock },
              { key: "in_progress" as const, title: "In Progress", icon: AlertCircle },
              { key: "done" as const, title: "Done", icon: CheckCircle2 },
            ] as const
          ).map((col) => {
            const colTasks = filteredTasks.filter(
              (t) => t.effectiveStatus === col.key
            );
            const Icon = col.icon;
            return (
              <div
                key={col.key}
                className="rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    <Icon className="w-3.5 h-3.5 text-indigo-500" />
                    <span>{col.title}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 text-[11px] font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                    {colTasks.length}
                  </span>
                </div>
                {colTasks.length === 0 ? (
                  <p className="text-[11px] text-zinc-400 italic px-1 py-4 text-center">
                    No tasks in {col.title}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {colTasks.map((act) => renderTaskCard(act, true))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
