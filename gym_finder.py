#!/usr/bin/env python3
"""
NYC Gym Finder - Uses Google Places API (New) to find gyms in the NYC metro area.
"""

import csv
import json
import os
import time
from dataclasses import dataclass, asdict
from datetime import datetime
from typing import Optional
import urllib.request
import urllib.error


@dataclass
class GymListing:
    """Represents a gym business listing."""
    name: str
    address: str
    phone: Optional[str]
    website: Optional[str]
    rating: Optional[float]
    rating_count: Optional[int]
    place_id: str
    latitude: float
    longitude: float
    types: str
    business_status: Optional[str]


# NYC Metro area search locations
NYC_SEARCH_LOCATIONS = [
    # Manhattan
    {"name": "Lower Manhattan", "lat": 40.7128, "lng": -74.0060},
    {"name": "Midtown Manhattan", "lat": 40.7549, "lng": -73.9840},
    {"name": "Upper East Side", "lat": 40.7736, "lng": -73.9566},
    {"name": "Upper West Side", "lat": 40.7870, "lng": -73.9754},
    {"name": "Harlem", "lat": 40.8116, "lng": -73.9465},
    {"name": "Washington Heights", "lat": 40.8398, "lng": -73.9392},
    {"name": "East Village", "lat": 40.7265, "lng": -73.9815},
    {"name": "Chelsea", "lat": 40.7465, "lng": -74.0014},

    # Brooklyn
    {"name": "Downtown Brooklyn", "lat": 40.6930, "lng": -73.9895},
    {"name": "Williamsburg", "lat": 40.7081, "lng": -73.9571},
    {"name": "Park Slope", "lat": 40.6710, "lng": -73.9814},
    {"name": "Bushwick", "lat": 40.6944, "lng": -73.9213},
    {"name": "Bay Ridge", "lat": 40.6346, "lng": -74.0287},
    {"name": "Flatbush", "lat": 40.6414, "lng": -73.9595},
    {"name": "Coney Island", "lat": 40.5755, "lng": -73.9707},
    {"name": "Crown Heights", "lat": 40.6694, "lng": -73.9422},

    # Queens
    {"name": "Long Island City", "lat": 40.7447, "lng": -73.9485},
    {"name": "Astoria", "lat": 40.7644, "lng": -73.9235},
    {"name": "Flushing", "lat": 40.7654, "lng": -73.8318},
    {"name": "Jamaica", "lat": 40.7029, "lng": -73.7898},
    {"name": "Forest Hills", "lat": 40.7185, "lng": -73.8468},
    {"name": "Bayside", "lat": 40.7612, "lng": -73.7692},
    {"name": "Rockaway Beach", "lat": 40.5862, "lng": -73.8170},

    # Bronx
    {"name": "South Bronx", "lat": 40.8176, "lng": -73.9182},
    {"name": "Fordham", "lat": 40.8619, "lng": -73.8985},
    {"name": "Riverdale", "lat": 40.9005, "lng": -73.9125},
    {"name": "Pelham Bay", "lat": 40.8506, "lng": -73.8365},
    {"name": "Throgs Neck", "lat": 40.8196, "lng": -73.8195},

    # Staten Island
    {"name": "St. George", "lat": 40.6437, "lng": -74.0765},
    {"name": "New Dorp", "lat": 40.5724, "lng": -74.1171},
    {"name": "Tottenville", "lat": 40.5083, "lng": -74.2369},

    # Nearby NJ
    {"name": "Jersey City", "lat": 40.7178, "lng": -74.0431},
    {"name": "Hoboken", "lat": 40.7440, "lng": -74.0324},
    {"name": "Newark", "lat": 40.7357, "lng": -74.1724},
    {"name": "Fort Lee", "lat": 40.8509, "lng": -73.9712},
]

SEARCH_RADIUS = 5000  # meters
REQUEST_DELAY = 0.1  # seconds between requests


class GooglePlacesClient:
    """Client for Google Places API (New)."""

    BASE_URL = "https://places.googleapis.com/v1"

    def __init__(self, api_key: str):
        self.api_key = api_key
        self.request_count = 0
        self.last_request_time = 0

    def _rate_limit(self):
        """Ensure we don't exceed rate limits."""
        elapsed = time.time() - self.last_request_time
        if elapsed < REQUEST_DELAY:
            time.sleep(REQUEST_DELAY - elapsed)
        self.last_request_time = time.time()

    def _make_request(self, endpoint: str, body: dict, field_mask: str) -> dict:
        """Make a POST request to the Google Places API (New)."""
        self._rate_limit()

        url = f"{self.BASE_URL}/{endpoint}"
        headers = {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": self.api_key,
            "X-Goog-FieldMask": field_mask,
        }

        data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")

        self.request_count += 1

        try:
            with urllib.request.urlopen(req, timeout=30) as response:
                return json.loads(response.read().decode())

        except urllib.error.HTTPError as e:
            error_body = e.read().decode() if e.fp else ""
            if e.code == 429:
                print("Rate limited, waiting 60 seconds...")
                time.sleep(60)
                return self._make_request(endpoint, body, field_mask)
            elif e.code == 400:
                error_data = json.loads(error_body) if error_body else {}
                raise Exception(f"Bad request: {error_data.get('error', {}).get('message', error_body)}")
            elif e.code == 403:
                error_data = json.loads(error_body) if error_body else {}
                raise Exception(f"API error: {error_data.get('error', {}).get('message', error_body)}")
            raise Exception(f"HTTP {e.code}: {error_body}")

    def nearby_search(self, lat: float, lng: float, radius: int = SEARCH_RADIUS) -> list[dict]:
        """Search for gyms near a location using the new API."""

        body = {
            "includedTypes": ["gym", "fitness_center"],
            "maxResultCount": 20,
            "locationRestriction": {
                "circle": {
                    "center": {
                        "latitude": lat,
                        "longitude": lng
                    },
                    "radius": float(radius)
                }
            }
        }

        field_mask = (
            "places.id,places.displayName,places.formattedAddress,"
            "places.nationalPhoneNumber,places.websiteUri,places.rating,"
            "places.userRatingCount,places.location,places.types,places.businessStatus"
        )

        data = self._make_request("places:searchNearby", body, field_mask)
        return data.get("places", [])


def parse_gym_listing(place: dict) -> GymListing:
    """Parse API result into a GymListing object."""

    location = place.get("location", {})
    display_name = place.get("displayName", {})

    return GymListing(
        name=display_name.get("text", "Unknown"),
        address=place.get("formattedAddress", "Unknown"),
        phone=place.get("nationalPhoneNumber"),
        website=place.get("websiteUri"),
        rating=place.get("rating"),
        rating_count=place.get("userRatingCount"),
        place_id=place.get("id", ""),
        latitude=location.get("latitude", 0),
        longitude=location.get("longitude", 0),
        types=", ".join(place.get("types", [])),
        business_status=place.get("businessStatus"),
    )


def save_to_csv(gyms: list[GymListing], filename: str):
    """Save gym listings to a CSV file."""
    if not gyms:
        print("No gyms to save.")
        return

    fieldnames = list(asdict(gyms[0]).keys())

    with open(filename, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for gym in gyms:
            writer.writerow(asdict(gym))

    print(f"Saved {len(gyms)} gyms to {filename}")


def main():
    api_key = os.environ.get("GOOGLE_PLACES_API_KEY") or "AIzaSyBJnWjXXa_ZK7uFSsfY2Qssx0wbKoeWfxw"

    if not api_key:
        print("No API key found. Set GOOGLE_PLACES_API_KEY environment variable.")
        return

    print("=" * 60)
    print("NYC Metro Area Gym Finder (Places API New)")
    print("=" * 60)
    print(f"Search locations: {len(NYC_SEARCH_LOCATIONS)}")
    print(f"Search radius: {SEARCH_RADIUS}m (~{SEARCH_RADIUS * 0.000621371:.1f} miles)")
    print()

    client = GooglePlacesClient(api_key)

    seen_place_ids = set()
    all_gyms = []

    for i, location in enumerate(NYC_SEARCH_LOCATIONS, 1):
        print(f"[{i}/{len(NYC_SEARCH_LOCATIONS)}] Searching {location['name']}...", end=" ")

        try:
            results = client.nearby_search(location["lat"], location["lng"])

            new_count = 0
            for place in results:
                place_id = place.get("id")
                if place_id and place_id not in seen_place_ids:
                    seen_place_ids.add(place_id)
                    gym = parse_gym_listing(place)
                    all_gyms.append(gym)
                    new_count += 1

            print(f"found {len(results)} results, {new_count} new")

        except Exception as e:
            print(f"Error: {e}")
            continue

    print()
    print("=" * 60)
    print(f"Total unique gyms found: {len(all_gyms)}")
    print(f"Total API requests made: {client.request_count}")
    print()

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    csv_filename = f"nyc_gyms_{timestamp}.csv"
    save_to_csv(all_gyms, csv_filename)

    json_filename = f"nyc_gyms_{timestamp}.json"
    with open(json_filename, "w", encoding="utf-8") as f:
        json.dump([asdict(g) for g in all_gyms], f, indent=2)
    print(f"Saved JSON to {json_filename}")

    if all_gyms:
        rated_gyms = [g for g in all_gyms if g.rating is not None]
        if rated_gyms:
            avg_rating = sum(g.rating for g in rated_gyms) / len(rated_gyms)
            print()
            print("Summary:")
            print(f"  Gyms with ratings: {len(rated_gyms)}")
            print(f"  Average rating: {avg_rating:.2f}")
            print(f"  Gyms with websites: {sum(1 for g in all_gyms if g.website)}")
            print(f"  Gyms with phone numbers: {sum(1 for g in all_gyms if g.phone)}")


if __name__ == "__main__":
    main()
