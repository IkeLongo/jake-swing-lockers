import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import UploadForm from "../app/staff/(protected)/imports/new/_components/UploadForm";

const router = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
};

test("Upload Demo shows a disabled Continue action with an arrow until a file is selected", () => {
  const markup = renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(UploadForm, { trackManOnly: true }),
    ),
  );
  const button = markup.match(/<button[^>]*type="submit"[\s\S]*?<\/button>/)?.[0];
  assert.ok(button);
  assert.match(button, /disabled=""/);
  assert.match(button, /Continue/);
  assert.match(button, /tabler-icon-arrow-right/);
  assert.doesNotMatch(button, /tabler-icon-upload/);
  assert.match(markup, /accept="\.xlsx,\.xls"/);
});

test("generic imports keep their upload action", () => {
  const markup = renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(UploadForm),
    ),
  );
  const button = markup.match(/<button[^>]*type="submit"[\s\S]*?<\/button>/)?.[0];
  assert.ok(button);
  assert.match(button, /Upload and parse/);
  assert.match(button, /tabler-icon-upload/);
});
