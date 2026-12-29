import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import TimeActivityChart from '../components/progress/TimeActivityChart';
import SleepChart from '../components/progress/SleepChart';
import Review from '../components/progress/Review';

export default function Progress() {
  const [tab, setTab] = useState("review");
  const { user } = useAuth();
  const { data: tasks = [], isLoading: loadingTasks } = useQuery({
    queryKey: ["tasks", user?.email],
    queryFn: () => user?.email ? base44.entities.Task.filter({ created_by: user.email }) : [],
  });

  const { data: completions = [], isLoading: loadingCompletions } = useQuery({
    queryKey: ["completions", user?.email, "full"],
    queryFn: () => user?.email ? base44.entities.TaskCompletion.filter({ created_by: user.email }, "-completed_date") : [],
  });

  const { data: sleep = [], isLoading: loadingSleep } = useQuery({
    queryKey: ["sleep", user?.email],
    queryFn: () => user?.email ? base44.entities.Sleep.filter({ created_by: user.email }, "-date", 100) : [],
  });

  const { data: allTodos = [], isLoading: loadingTodos } = useQuery({
    queryKey: ["todos", user?.email],
    queryFn: () => user?.email ? base44.entities.TodoItem.filter({ created_by: user.email }) : [],
  });

  const completedTodos = allTodos.filter(t => t.is_done && t.completed_at);
  if (loadingTasks || loadingSleep || loadingCompletions || loadingTodos) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
      </div>
    );
  }

  return (
    <div className="app-page progress-page">
      <h1 className="text-3xl font-bold text-slate-900 tracking-tight mb-2">Progress</h1>
      <p className="text-slate-500 mb-8">Your week, in perspective.</p>

      {/* Tabs */}
      <div className="flex gap-2 mb-8 border-b border-slate-200">
        {[
          { key: "review", label: "Review" },
          { key: "activity", label: "Activity" },
          { key: "sleep", label: "Sleep" },
        ].map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-4 py-2 font-medium transition-colors ${
              tab === key
                ? "text-indigo-600 border-b-2 border-indigo-600"
                : "text-slate-600 hover:text-slate-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "review" && <Review {...{user, sleep, completions, todos:allTodos}}/>}
      {tab === "activity" && (
        <div className="space-y-8">
          <TimeActivityChart tasks={tasks} completions={completions} completedTodos={completedTodos} />

        </div>
      )}

      {tab === "sleep" && <SleepChart sleepData={sleep} />}
    </div>
  );
}
