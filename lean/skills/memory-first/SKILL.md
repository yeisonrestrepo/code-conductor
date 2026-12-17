---
name: memory-first
description: "Cheapest-first lookup order for when a question may already be answered: project and global memory, grep/glob, then a targeted read"
type: skill
---

# Memory-First

When a question may already be answered, look in the cheapest place first, because each step costs less context than the next. Stop at the step that answers it. When you already know which file and lines you need, go straight there.

## Order

### 1. Memory
Check `.claude/memory/project.md` (project) and `~/.claude/memory/personal.md` (global preferences); they hold decisions already made, and redoing one wastes the user's time.

```
Grep pattern="<keyword>" path=".claude/memory/project.md"
Grep pattern="<keyword>" path="~/.claude/memory/personal.md"
```

### 2. Grep / Glob
For a pattern or a path, Grep or Glob answers without loading whole files.

### 3. Targeted Read
Read with `offset` and `limit` once you know roughly which lines matter. The `pre-tool-use` hook checks `Read` calls on files over 150 lines that carry no `limit`.
