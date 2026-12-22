import projectsData from "@/data/projects.json";
import type { Project } from "@/types";

const STATUS_ORDER = ["ongoing", "complete", "archived"];
const rank = (project: Project) => STATUS_ORDER.indexOf(project.status);

/** What is being worked on first, then what is finished, the most relevant leading each. */
export const projects = [...(projectsData as Project[])].sort(
  (a, b) => rank(a) - rank(b) || (b.relevance || 0) - (a.relevance || 0),
);
