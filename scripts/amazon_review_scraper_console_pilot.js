// Console Pilot–compatible Amazon review scraper.
// Contract: result = (async () => { return { status, message, data }; })();
// Extension awaits the Promise. Set SETTINGS.enableDownload = false to skip in-page CSV (extension can save).

result = (async () => {
  // =========================
  // SETTINGS
  // =========================
  const SETTINGS = {
    maxPagesPerStar: 10,
    delayMs: 1200,
    filenamePrefix: "amazon_reviews",
    starOrder: ["five_star", "four_star", "three_star", "two_star", "one_star"],
    onlyCurrentMarketplaceRegion: true,
    stopBucketWhenNoNewRows: true,
    verbose: true,
    /** If true, trigger browser download from the page when reviews exist. If false, only return data (extension may save). */
    enableDownload: true,
  };

  // =========================
  // REGION / DOMAIN MAPPING
  // =========================
  const REGION_CONFIG = {
    aliases: {
      "us": "us", "usa": "us", "united states": "us",
      "uk": "uk", "gb": "uk", "united kingdom": "uk", "great britain": "uk", "england": "uk",
      "germany": "de", "de": "de", "deutschland": "de",
      "france": "fr", "fr": "fr",
      "italy": "it", "it": "it",
      "netherlands": "nl", "nl": "nl", "holland": "nl",
      "poland": "pl", "pl": "pl",
      "belgium": "be", "be": "be",
      "canada": "ca", "ca": "ca",
      "spain": "es", "es": "es",
    },
    domains: {
      "us": "www.amazon.com", "uk": "www.amazon.co.uk", "de": "www.amazon.de",
      "fr": "www.amazon.fr", "it": "www.amazon.it", "nl": "www.amazon.nl",
      "pl": "www.amazon.pl", "be": "www.amazon.com.be", "ca": "www.amazon.ca", "es": "www.amazon.es",
    },
    reviewRegionText: {
      "us": "United States", "uk": "United Kingdom", "de": "Germany", "fr": "France",
      "it": "Italy", "nl": "Netherlands", "pl": "Poland", "be": "Belgium", "ca": "Canada", "es": "Spain",
    }
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (...args) => SETTINGS.verbose && console.log(...args);
  const warn = (...args) => console.warn(...args);
  const errlog = (...args) => console.error(...args);

  const escapeCsv = (v) => {
    const s = (v ?? "").toString().replace(/\r?\n/g, " ").trim();
    return `"${s.replace(/"/g, '""')}"`;
  };

  const sanitizeFilename = (name) => {
    return (name || "amazon_reviews")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/\s+/g, "_")
      .slice(0, 180);
  };

  const downloadCsv = (rows, fname) => {
    const headers = [
      "ReviewID", "ProductCode", "Review", "Date", "Title", "Rating", "Badge",
      "UserName", "ReviewURL", "Region", "StarFilter", "Marketplace", "MainProductRating", "MainProductRatingCount",
    ];
    const csv =
      headers.join(",") + "\n" +
      rows.map((row) => headers.map((h) => escapeCsv(row[h])).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fname.endsWith(".csv") ? fname : `${fname}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const safeText = (node, selector) => {
    try {
      return node.querySelector(selector)?.textContent?.trim() || "";
    } catch {
      return "";
    }
  };

  const currentHost = () => location.hostname.toLowerCase();

  const getMarketplaceCodeFromHost = () => {
    const host = currentHost();
    const hit = Object.entries(REGION_CONFIG.domains).find(([, domain]) => host === domain);
    return hit ? hit[0] : "";
  };

  const getMarketplaceRegionText = () => {
    const code = getMarketplaceCodeFromHost();
    return REGION_CONFIG.reviewRegionText[code] || "";
  };

  const getAsin = () => {
    const path = location.pathname || "";
    let m = path.match(/\/product-reviews\/([A-Z0-9]{10})/i);
    if (m) return m[1].toUpperCase();
    m = path.match(/\/dp\/([A-Z0-9]{10})/i);
    if (m) return m[1].toUpperCase();
    m = path.match(/\/gp\/product\/([A-Z0-9]{10})/i);
    if (m) return m[1].toUpperCase();
    return "";
  };

  const isReviewPage = () => {
    const path = (location.pathname || "").toLowerCase();
    return /\/product-reviews\//.test(path);
  };

  const snapshotPage = () => ({
    finalUrl: typeof location !== "undefined" ? location.href : "",
    pageTitle: typeof document !== "undefined" ? (document.title || "") : "",
    currentPath: typeof location !== "undefined" ? (location.pathname || "") : "",
  });

  /** Suggested output filename (with .csv). */
  const buildFilename = (asin, marketplaceCode) =>
    sanitizeFilename(`${SETTINGS.filenamePrefix}_${asin || "unknown"}_${marketplaceCode || "unknown"}`) + ".csv";

  /** Base meta object; pass partial overrides (e.g. finalUrl, pageType). */
  const buildMeta = (partial = {}) => {
    const snap = snapshotPage();
    return {
      finalUrl: partial.finalUrl ?? snap.finalUrl,
      pageTitle: partial.pageTitle ?? snap.pageTitle,
      currentPath: partial.currentPath ?? snap.currentPath,
      pageType: partial.pageType ?? (isReviewPage() ? "review_page" : "unknown"),
      targetRegion: partial.targetRegion ?? "",
      marketplaceCode: partial.marketplaceCode ?? "",
      mainProductRating: partial.mainProductRating ?? "",
      mainProductRatingCount: partial.mainProductRatingCount ?? "",
      processedAt: new Date().toISOString(),
      bucketsAttempted: partial.bucketsAttempted ?? 0,
      bucketsCompleted: partial.bucketsCompleted ?? 0,
      maxPagesPerStar: SETTINGS.maxPagesPerStar,
      availableStarsAtStart: partial.availableStarsAtStart ?? {},
      reviewPageConfirmed: partial.reviewPageConfirmed ?? isReviewPage(),
      bucketStats: partial.bucketStats ?? [],
      downloadAttempted: partial.downloadAttempted ?? false,
      downloadTriggered: partial.downloadTriggered ?? false,
      shouldDownloadFile: partial.shouldDownloadFile ?? false,
      ...(partial.errorPhase != null ? { errorPhase: partial.errorPhase } : {}),
    };
  };

  const buildData = ({
    asin,
    marketplace,
    reviewCount,
    filename,
    reviews,
    meta,
    shouldDownloadFile,
  }) => ({
    asin: asin || "",
    marketplace: marketplace || "",
    reviewCount: reviewCount ?? 0,
    filename: filename || "",
    reviews: reviews || [],
    meta: { ...meta, shouldDownloadFile: shouldDownloadFile ?? false },
    shouldDownloadFile: shouldDownloadFile ?? false,
  });

  /** Not on /product-reviews/ — structured error (no throw). */
  const errorNonReviewPage = (asinVal, marketplaceCode, productMetaEarly) => {
    const snap = snapshotPage();
    return {
      status: "error",
      message:
        "Expected a product-reviews page (path containing /product-reviews/). Open a review URL from your Filtered links column.",
      data: buildData({
        asin: asinVal || getAsin(),
        marketplace: marketplaceCode || currentHost(),
        reviewCount: 0,
        filename: buildFilename(asinVal || getAsin(), marketplaceCode),
        reviews: [],
        shouldDownloadFile: false,
        meta: buildMeta({
          pageType: "non_review_page",
          targetRegion: getMarketplaceRegionText(),
          marketplaceCode: marketplaceCode || getMarketplaceCodeFromHost(),
          mainProductRating: productMetaEarly?.mainRating ?? "",
          mainProductRatingCount: productMetaEarly?.mainRatingCount ?? "",
          reviewPageConfirmed: false,
          downloadAttempted: false,
          downloadTriggered: false,
          shouldDownloadFile: false,
        }),
      }),
    };
  };

  const parseRegionFromDateLine = (dateLine) => {
    const m = (dateLine || "").match(/Reviewed in\s+(.*?)\s+on\s+/i);
    return m ? m[1].replace(/^the\s+/i, "").trim() : "";
  };

  const parseRatingNumber = (ratingAlt) => {
    const m = (ratingAlt || "").match(/([0-9]+(?:\.[0-9]+)?)/);
    return m ? m[1] : "";
  };

  const parseBadge = (node) => {
    const verified = node.querySelector('[data-hook="avp-badge"]')?.textContent?.trim();
    if (verified) return verified;
    const vine = node.querySelector('[data-hook="vine-review-badge"]')?.textContent?.trim();
    if (vine) return vine;
    const stripText = node.querySelector(".review-format-strip")?.textContent || "";
    if (/Verified Purchase/i.test(stripText)) return "Verified Purchase";
    if (/Vine Customer Review/i.test(stripText)) return "Vine Customer Review";
    return "";
  };

  const extractTitleSafely = (node) => {
    const titleNode = node.querySelector('[data-hook="review-title"]');
    if (!titleNode) return "";
    const isRatingText = (text) => {
      const t = (text || "").replace(/\s+/g, " ").trim();
      return /out of 5 stars/i.test(t);
    };
    const spanTexts = Array.from(titleNode.querySelectorAll("span"))
      .map((s) => (s.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const nonRatingSpans = spanTexts.filter((t) => !isRatingText(t));
    if (nonRatingSpans.length) return nonRatingSpans[nonRatingSpans.length - 1];
    const clone = titleNode.cloneNode(true);
    Array.from(clone.querySelectorAll("span")).forEach((span) => {
      const txt = (span.textContent || "").replace(/\s+/g, " ").trim();
      if (isRatingText(txt)) span.remove();
    });
    clone.querySelectorAll(".a-icon-alt, i, svg").forEach((el) => el.remove());
    const fallback = (clone.textContent || "").replace(/\s+/g, " ").trim();
    if (fallback && !isRatingText(fallback)) return fallback;
    return "";
  };

  const firstReviewId = () => document.querySelector('li[data-hook="review"]')?.id || "";

  const waitForFirstReviewChange = async (oldId, tries = 30, interval = 400) => {
    for (let i = 0; i < tries; i++) {
      await sleep(interval);
      const cur = firstReviewId();
      if (cur && cur !== oldId) return true;
    }
    return false;
  };

  const waitForReviewsToExist = async (tries = 30, interval = 400) => {
    for (let i = 0; i < tries; i++) {
      await sleep(interval);
      if (document.querySelectorAll('li[data-hook="review"]').length > 0) return true;
    }
    return false;
  };

  const ensureSortMostRecent = async () => {
    const sortSelect = document.querySelector('select[data-hook="review-sort"]');
    if (sortSelect && sortSelect.value !== "recent") {
      log("Changing sort to recent...");
      sortSelect.value = "recent";
      sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(1800);
    }
  };

  const hasZeroReviewsMessageForRegion = (targetRegion) => {
    if (!targetRegion) return false;
    const text = document.body.innerText || "";
    const escaped = targetRegion.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return [
      new RegExp(`There are\\s+0\\s+reviews\\s+from\\s+${escaped}`, "i"),
      new RegExp(`0\\s+reviews\\s+from\\s+${escaped}`, "i"),
    ].some((re) => re.test(text));
  };

  const activeStarBucketText = () => {
    const m = (document.body.innerText || "").match(/FILTERED BY\s+([1-5])\s*star/i);
    return m ? `${m[1]} star` : "";
  };

  const mapStarParamToPretty = (star) => ({
    five_star: "5 star", four_star: "4 star", three_star: "3 star", two_star: "2 star", one_star: "1 star",
  })[star] || star;

  const collectAvailableStarLinks = () => {
    const stars = ["five_star", "four_star", "three_star", "two_star", "one_star"];
    const result = {};
    for (const star of stars) {
      result[star] = Array.from(document.querySelectorAll(`a[href*="filterByStar=${star}"]`)).map((a) => ({
        text: a.textContent.trim(),
        href: a.href,
        visible: a.offsetParent !== null,
      }));
    }
    return result;
  };

  const extractMainProductRating = () => {
    const candidates = [
      "#acrPopover", 'span[data-hook="rating-out-of-text"]', ".averageStarRatingNumerical",
      '[data-hook="cr-average-stars-rating-text"]', ".a-icon-alt",
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      const txt = el?.textContent?.trim() || el?.getAttribute?.("title") || "";
      const m = txt.match(/([0-9]+(?:\.[0-9]+)?)\s*out of\s*5/i);
      if (m) return { rawText: txt, rating: m[1] };
    }
    return { rawText: "", rating: "" };
  };

  const extractMainProductRatingCount = () => {
    const candidates = ["#acrCustomerReviewText", '[data-hook="total-review-count"]', ".totalReviewCount"];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      const txt = el?.textContent?.trim() || "";
      const m = txt.replace(/,/g, "").match(/([0-9]+)/);
      if (m) return { rawText: txt, ratingCount: m[1] };
    }
    return { rawText: "", ratingCount: "" };
  };

  const clickStarFilter = async (star) => {
    const candidates = Array.from(document.querySelectorAll(`a[href*="filterByStar=${star}"]`));
    if (SETTINGS.verbose) {
      log(`Looking for star filter: ${star}`);
      log("Candidates:", candidates.map((a) => ({ text: a.textContent.trim(), href: a.href, visible: a.offsetParent !== null })));
    }
    const link = candidates.find((a) => a.offsetParent !== null) || candidates[0] || null;
    if (!link) {
      warn(`Could not find star filter link for ${star}. Skipping this bucket.`);
      return false;
    }
    const old = firstReviewId();
    link.click();
    const changed = await waitForFirstReviewChange(old);
    if (!changed) await sleep(1200);
    await ensureSortMostRecent();
    await waitForReviewsToExist(10, 300).catch(() => {});
    return true;
  };

  const clickNextPage = async () => {
    const next =
      document.querySelector("#cm_cr-pagination_bar > ul > li.a-last > a") ||
      document.querySelector("li.a-last > a");
    if (!next) return false;
    const old = firstReviewId();
    next.click();
    const changed = await waitForFirstReviewChange(old);
    await sleep(700);
    return changed;
  };

  const extractReviewsFromDom = (asin, targetRegion, starFilter, productMeta) => {
    const marketplace = currentHost();
    const nodes = Array.from(document.querySelectorAll('li[data-hook="review"]'));
    const rows = nodes
      .map((node) => {
        try {
          const reviewId = (node.id || "").trim();
          if (!reviewId) return null;
          const userName = safeText(node, ".a-profile-name");
          const title = extractTitleSafely(node);
          const ratingAlt =
            node.querySelector('[data-hook="review-star-rating"] .a-icon-alt')?.textContent?.trim() ||
            node.querySelector('[data-hook="cmps-review-star-rating"] .a-icon-alt')?.textContent?.trim() ||
            node.querySelector(".a-icon-alt")?.textContent?.trim() || "";
          const rating = parseRatingNumber(ratingAlt);
          const dateLine = safeText(node, '[data-hook="review-date"]');
          const region = parseRegionFromDateLine(dateLine);
          const reviewText =
            node.querySelector('[data-hook="review-body"] span')?.textContent?.trim() ||
            node.querySelector('[data-hook="review-body"]')?.textContent?.trim() || "";
          const badge = parseBadge(node);
          const titleNode = node.querySelector('[data-hook="review-title"]');
          const reviewUrlRel = titleNode?.getAttribute("href") || "";
          const reviewUrl = reviewUrlRel ? new URL(reviewUrlRel, location.origin).toString() : "";
          return {
            ReviewID: reviewId,
            ProductCode: asin,
            Review: reviewText,
            Date: dateLine,
            Title: title,
            Rating: rating,
            Badge: badge,
            UserName: userName,
            ReviewURL: reviewUrl,
            Region: region,
            StarFilter: starFilter,
            Marketplace: marketplace,
            MainProductRating: productMeta.mainRating || "",
            MainProductRatingCount: productMeta.mainRatingCount || "",
          };
        } catch (e) {
          warn("Failed to parse one review node:", e);
          return null;
        }
      })
      .filter(Boolean);
    if (!SETTINGS.onlyCurrentMarketplaceRegion || !targetRegion) return rows;
    return rows.filter((r) => r.Region === targetRegion);
  };

  // ---------- Main ----------
  const asin = getAsin();
  const marketplaceCode = getMarketplaceCodeFromHost();
  const targetRegion = getMarketplaceRegionText();
  const marketplaceDisplay = marketplaceCode || currentHost();

  if (!asin) {
    const snap = snapshotPage();
    return {
      status: "error",
      message: "Could not detect ASIN from the URL. Use a product-reviews or product URL that contains a 10-character ASIN.",
      data: buildData({
        asin: "",
        marketplace: marketplaceDisplay,
        reviewCount: 0,
        filename: buildFilename("", marketplaceCode),
        reviews: [],
        shouldDownloadFile: false,
        meta: buildMeta({
          pageType: "unknown",
          targetRegion,
          marketplaceCode,
          reviewPageConfirmed: isReviewPage(),
          downloadAttempted: false,
          downloadTriggered: false,
          shouldDownloadFile: false,
        }),
      }),
    };
  }

  const productRatingInfoEarly = extractMainProductRating();
  const productRatingCountInfoEarly = extractMainProductRatingCount();
  const productMetaEarly = {
    mainRating: productRatingInfoEarly.rating,
    mainRatingCount: productRatingCountInfoEarly.ratingCount,
  };

  if (!isReviewPage()) {
    return errorNonReviewPage(asin, marketplaceCode, productMetaEarly);
  }

  log("ASIN:", asin);
  log("Host:", currentHost());
  log("Marketplace code:", marketplaceCode || "(unknown)");
  log("Target review region:", targetRegion || "(not detected)");

  const productRatingInfo = productRatingInfoEarly;
  const productRatingCountInfo = productRatingCountInfoEarly;
  const productMeta = {
    mainRating: productRatingInfo.rating,
    mainRatingCount: productRatingCountInfo.ratingCount,
  };

  log("Main product rating:", productRatingInfo);
  log("Main product rating count:", productRatingCountInfo);
  const availableStarsAtStart = collectAvailableStarLinks();
  log("Available star links at start:", availableStarsAtStart);

  const allRows = [];
  const seen = new Set();
  const filename = buildFilename(asin, marketplaceCode);
  const bucketStats = [];
  let bucketsAttempted = 0;
  let bucketsCompleted = 0;

  try {
    await ensureSortMostRecent();

    for (const star of SETTINGS.starOrder) {
      bucketsAttempted++;
      try {
        log(`\n===== STAR BUCKET: ${star} (${mapStarParamToPretty(star)}) =====`);
        const movedToStar = await clickStarFilter(star);
        if (!movedToStar) {
          log(`Skipping ${star} because filter could not be applied.`);
          bucketStats.push({ star, pagesVisited: 0, newReviews: 0 });
          continue;
        }
        bucketsCompleted++;
        const countBeforeBucket = allRows.length;
        let pagesVisited = 0;

        await sleep(SETTINGS.delayMs);
        const activeText = activeStarBucketText();
        if (activeText) log("Active filter on page:", activeText);
        if (SETTINGS.onlyCurrentMarketplaceRegion && targetRegion && hasZeroReviewsMessageForRegion(targetRegion)) {
          log(`No reviews for target region "${targetRegion}" in this bucket. Skipping.`);
          bucketStats.push({ star, pagesVisited: 0, newReviews: allRows.length - countBeforeBucket });
          continue;
        }

        for (let page = 1; page <= SETTINGS.maxPagesPerStar; page++) {
          try {
            pagesVisited++;
            const rows = extractReviewsFromDom(asin, targetRegion, star, productMeta);
            let newCount = 0;
            for (const r of rows) {
              if (!seen.has(r.ReviewID)) {
                seen.add(r.ReviewID);
                allRows.push(r);
                newCount++;
              }
            }
            log(`Star=${star} Page=${page}: parsed=${rows.length} new=${newCount} total=${allRows.length}`);
            if (rows.length === 0) log("No region-matching reviews found on this page.");
            if (SETTINGS.stopBucketWhenNoNewRows && newCount === 0) {
              log("No new reviews detected, stopping this star bucket.");
              break;
            }
            if (page >= SETTINGS.maxPagesPerStar) break;
            await sleep(SETTINGS.delayMs);
            const moved = await clickNextPage();
            if (!moved) {
              log("No next page / page did not change, stopping this star bucket.");
              break;
            }
            await sleep(SETTINGS.delayMs);
          } catch (pageErr) {
            errlog(`Error on star=${star}, page=${page}:`, pageErr);
            break;
          }
        }
        bucketStats.push({
          star,
          pagesVisited,
          newReviews: allRows.length - countBeforeBucket,
        });
      } catch (starErr) {
        errlog(`Error while processing star bucket ${star}:`, starErr);
        bucketStats.push({ star, pagesVisited: 0, newReviews: 0 });
        continue;
      }
    }

    const reviewCount = allRows.length;
    const shouldDl = reviewCount > 0 && SETTINGS.enableDownload === true;
    let downloadAttempted = false;
    let downloadTriggered = false;

    log(`\nDONE. Total unique reviews collected: ${reviewCount}`);

    if (reviewCount > 0) {
      downloadAttempted = SETTINGS.enableDownload === true;
      if (SETTINGS.enableDownload) {
        downloadCsv(allRows, filename);
        downloadTriggered = true;
        log(`Downloaded (in-page): ${filename}`);
      } else {
        log("enableDownload=false — skipping in-page CSV; data returned for extension/backend.");
      }
    } else {
      warn("No reviews collected. No CSV download.");
    }

    const baseMeta = buildMeta({
      pageType: "review_page",
      targetRegion,
      marketplaceCode,
      mainProductRating: productMeta.mainRating,
      mainProductRatingCount: productMeta.mainRatingCount,
      bucketsAttempted,
      bucketsCompleted,
      availableStarsAtStart,
      reviewPageConfirmed: true,
      bucketStats,
      downloadAttempted,
      downloadTriggered,
      shouldDownloadFile: shouldDl,
    });

    if (reviewCount === 0) {
      return {
        status: "no_data",
        message: "No reviews collected for this product/region after processing star buckets (filters may exclude all visible reviews).",
        data: buildData({
          asin,
          marketplace: marketplaceDisplay,
          reviewCount: 0,
          filename,
          reviews: [],
          shouldDownloadFile: false,
          meta: {
            ...baseMeta,
            downloadAttempted: false,
            downloadTriggered: false,
            shouldDownloadFile: false,
          },
        }),
      };
    }

    return {
      status: "success",
      message: `Collected ${reviewCount} unique review(s).`,
      data: buildData({
        asin,
        marketplace: marketplaceDisplay,
        reviewCount,
        filename,
        reviews: allRows,
        shouldDownloadFile: shouldDl,
        meta: baseMeta,
      }),
    };
  } catch (fatalErr) {
    errlog("Fatal script error:", fatalErr);
    return {
      status: "error",
      message: fatalErr?.message || String(fatalErr),
      data: buildData({
        asin: asin || "",
        marketplace: marketplaceDisplay,
        reviewCount: allRows.length,
        filename,
        reviews: allRows,
        shouldDownloadFile: false,
        meta: buildMeta({
          pageType: isReviewPage() ? "review_page" : "unknown",
          targetRegion,
          marketplaceCode,
          mainProductRating: productMeta.mainRating,
          mainProductRatingCount: productMeta.mainRatingCount,
          bucketsAttempted,
          bucketsCompleted,
          availableStarsAtStart,
          bucketStats,
          reviewPageConfirmed: isReviewPage(),
          downloadAttempted: false,
          downloadTriggered: false,
          shouldDownloadFile: false,
          errorPhase: "fatal_catch",
        }),
      }),
    };
  }
})();
