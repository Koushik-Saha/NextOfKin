import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import LandingPage from "@/app/(public)/page";

it("renders the product name", () => {
  expect(renderToStaticMarkup(<LandingPage />)).toContain("NextOfKin");
});
