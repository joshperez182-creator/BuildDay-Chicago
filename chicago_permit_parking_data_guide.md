# Chicago Residential Permit Parking Data Guide

This document outlines the official data sources, API endpoints, companion mapping datasets, and implementation notes for building an application that tracks residential permit parking zones in Chicago.

---

## 1. Primary Source: Chicago Data Portal (`u9xt-hiju`)

The official **Parking Permit Zones** dataset is maintained by the City of Chicago, is free and public, and is updated whenever the City Council passes or rescinds residential zone ordinances.

* **Web Portal:** [Chicago Data Portal - Parking Permit Zones](https://data.cityofchicago.org/Transportation/Parking-Permit-Zones/u9xt-hiju)
* **Dataset ID:** `u9xt-hiju`
* **Direct API Endpoints (Socrata Open Data API / SODA):**
  * **JSON:** `https://data.cityofchicago.org/resource/u9xt-hiju.json`
  * **CSV Export:** `https://data.cityofchicago.org/api/views/u9xt-hiju/rows.csv?accessType=DOWNLOAD`

### Dataset Contents & Key Fields
The dataset contains roughly 10,400+ street segment records, where each row represents a specific block side:

| Field | Description |
| :--- | :--- |
| `zone` | The residential parking permit zone number. |
| `status` | Ordinance status (e.g., `ACTIVE` vs. `RESCINDED`). Always filter by `status='ACTIVE'`. |
| `street_direction` | Cardinal prefix (`N`, `S`, `E`, `W`). |
| `street_name` | Name of the street (e.g., `ROSCOE`, `CLARK`). |
| `street_type` | Suffix (`ST`, `AVE`, `BLVD`, etc.). |
| `address_range_low` | Starting house number for the permitted block segment. |
| `address_range_high` | Ending house number for the permitted block segment. |
| `odd_even` | Side of the street affected (`O` for Odd, `E` for Even, or blank/both). |
| `ward` | The Chicago ward number containing the segment. |

> **Note on Duplicate Portal Views:** When browsing the Chicago Data Portal, you may encounter a view with ID `qiag-khha`. That is a community-created filtered view built on top of `u9xt-hiju`. Point your application directly to `u9xt-hiju` to ensure you receive the raw, canonical city feed.

---

## 2. Companion Dataset for Map Rendering

The `u9xt-hiju` dataset provides tabular address ranges (e.g., *1200–1299 W Roscoe St, Even side*) rather than geographic coordinates or polylines. To display these zones visually on a map, join the tabular address ranges against the city's street centerline geometry:

* **Street Center Lines (Chicago Data Portal):** Search the portal for **"Street Center Lines"** and export as **GeoJSON** or **Shapefile**.
* **How to Use:** The centerline dataset includes line geometries along with left/right from-to address ranges. You can match each permit zone row to its corresponding street block polyline and apply a slight directional offset to highlight the `Odd` or `Even` side of the street.

---

## 3. Implementation Notes & Gotchas

* **Enforcement Hours Are Missing:** The City dataset identifies *which* permit zone applies to a block, but it does **not** reliably specify the hours of enforcement (e.g., 24/7, 6:00 PM–6:00 AM, or event-only hours near venues like Wrigley Field). To display enforcement hours, consider combining the city data with crowdsourced sign photos/reports from users or cross-referencing local ward office listings.
* **Buffer Zones:** Some Chicago permit zones designate adjacent streets as "buffer zones"—blocks where residents are eligible to purchase a zone permit, even though the block itself does not restrict parking to permit holders. Check the `status` and buffer indicators in the dataset so your app does not falsely warn drivers of ticketing on buffer blocks.
* **Querying & Caching Strategy:**
  * Because the dataset updates periodically via City Council ordinances rather than in real time, the cleanest architecture is to sync the full dataset into your own spatial database (e.g., PostGIS) once a week via a scheduled cron job.
  * If querying the Socrata API directly, use **SoQL** parameters to filter server-side (e.g., `?$where=status='ACTIVE' AND street_name='CLARK'`) and register for a free **Socrata App Token** on the portal to avoid API rate throttling.