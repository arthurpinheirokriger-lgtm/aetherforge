import { createFileRoute } from "@tanstack/react-router";
import { ForjaApp } from "@/components/forja-app";

export const Route = createFileRoute("/forja")({ component: ForjaApp });
