import { Response } from "express";
import { ApiHeaderOptions } from "@nestjs/swagger";

export type PaginationInput = {
  page?: number;
  limit?: number;
};

export type Pagination = {
  page: number;
  limit: number;
  offset: number;
};

export type PaginationMeta = {
  page: number;
  limit: number;
  totalCount: number;
  totalPages: number;
};

export const paginationHeaders: ApiHeaderOptions[] = [
  { name: "X-Page", description: "Current page", schema: { type: "integer" } },
  { name: "X-Limit", description: "Page size", schema: { type: "integer" } },
  {
    name: "X-Total-Count",
    description: "Total matching records",
    schema: { type: "integer" },
  },
  {
    name: "X-Total-Pages",
    description: "Total pages",
    schema: { type: "integer" },
  },
];

export function normalizePagination(input: PaginationInput): Pagination {
  const page = Math.max(1, Number(input.page) || 1);
  const rawLimit = Number(input.limit) || 20;
  const limit = Math.min(100, Math.max(1, rawLimit));

  return {
    page,
    limit,
    offset: (page - 1) * limit,
  };
}

export function createPaginationMeta(
  page: number,
  limit: number,
  totalCount: number,
): PaginationMeta {
  return {
    page,
    limit,
    totalCount,
    totalPages: Math.ceil(totalCount / limit),
  };
}

export function setPaginationHeaders(res: Response, meta: PaginationMeta) {
  res.setHeader("X-Page", String(meta.page));
  res.setHeader("X-Limit", String(meta.limit));
  res.setHeader("X-Total-Count", String(meta.totalCount));
  res.setHeader("X-Total-Pages", String(meta.totalPages));
}
