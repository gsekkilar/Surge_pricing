# Chicago taxi surge pricing

Replay a rush of synthetic Chicago taxi pickups and watch demand move from the Loop to River North. The pipeline runs locally with Python 3.11+ and its standard library. An interactive Google street map locates each neighborhood and pickup. The catchment diagram also works offline.

## Run the demo

From the repository root, run:

```sh
python3 -m surge_pricing
```

Open `demo-output/report.html` and press **Play replay** to follow 59 pickups across 12 windows. The report opens on the first Loop surge. Five pickups inside 500 m turn a $20 fare into $40. Move one window forward to see all three fares return to $20, then follow the next rush into River North and West Loop.

- **Add Google streets to the demand map.** Under **Add Google street map**, enter a Maps JavaScript API browser key. Pickup dots and all three 500 m catchments appear together on the interactive street map. Pan, zoom, play, or select an offset in the same panel. Select **Remember on this browser** to reconnect automatically on later visits to the same origin. **Forget saved key** clears it. With a website-restricted key, serve the report with `python3 -m http.server 8000 --bind 127.0.0.1 --directory demo-output`, open `http://127.0.0.1:8000/report.html` and allow that origin in the key restrictions. The same panel shows a local catchment diagram before connection or while offline. [Google Maps demo key guide](https://developers.google.com/maps/documentation/javascript/demo-key)
- **Inspect the calculation.** In window six, offset 25 falls inside both the Loop and River North catchments. Offset 22 falls outside all three. Click either offset to inspect its location. The pipeline panels show the offsets, match count, cache size and history length for the selected window.
- **Compare the design choices.** The design notes connect the radius calculation to the original pairwise comparison and show the original latency measurements behind the Redis serving path and PostgreSQL history sink.

To generate a fresh replay while keeping an earlier result, pass `--output demo-output/second-run`.

### Recover the personal demo key

The [encrypted backup](config/personal-demo-key.age) uses age with the maintainer’s Ed25519 SSH public key. Keep a recoverable copy of the matching private key. On macOS, with `age` installed, copy the decrypted browser key to the clipboard and paste it into **Add Google street map**:

```sh
age --decrypt --identity ~/.ssh/id_ed25519 config/personal-demo-key.age | pbcopy
```

The website continues to use its separately configured `SURGE_MAPS_BROWSER_KEY`.

## What runs locally

| Original component | Local equivalent |
| --- | --- |
| S3 Chicago taxi dataset | Bundled synthetic pickup CSV |
| Kafka `location` topic | Lazy single-partition iterator, with a zero-based offset for each row |
| Spark micro-batches | UTC event-time windows of 10 seconds, including empty windows between pickups |
| Redis | In-memory latest count and multiplier per site |
| PostgreSQL | SQLite history keyed by window start and site |
| Dash map | Google Maps, offline catchments, and a window-by-window event inspector |

Each pickup counts at every site within 0.5 km (inclusive), using great-circle distance. Counts reset on UTC clock boundaries at seconds 00, 10, 20, 30, 40 and 50. The demo assigns 1.00× for zero or one pickup, adds 0.25× per additional pickup and caps the multiplier at 2.00×. These thresholds are illustrative. The replay covers the first occupied window through the last and publishes its results together after validation succeeds.

To inspect the same history behind the map, run:

```sh
sqlite3 demo-output/history.sqlite3 "SELECT datetime(window_start,'unixepoch'), site, pickups, multiplier FROM history ORDER BY window_start, site;"
```

To replay your own CSV, use `--input path/to/pickups.csv --output demo-output/custom`. Match the [fixture header](surge_pricing/pickups.csv), supply unique event IDs, timezone-aware ISO timestamps in nondecreasing order, and decimal latitude and longitude. Each replay supports up to 360 consecutive windows (one hour). The mocks model a finite ordered stream on one machine. Broker failover, late-event reconciliation, and distributed throughput belong to a live deployment.

Run the regression suite with `python3 -m unittest discover -s tests -v`. For a packaged installation, run `python3 -m pip install .` in a virtual environment and use `surge-demo`.

## Original project

The sections below describe the original distributed prototype. Its Kafka, Spark and Redis materials are retained for reference.

### Introduction

Companies like Uber, Lyft, and other taxi services, increase taxi fares when there are more ride requests in a particular area. They do this in order to make sure that the cabs are available for those people who are willing to pay the higher fare. Let us consider a common scenario where a person pays $20 to watch a game and then pays $80 for a cab ride to go back home makes anyone upset.

This leads to the goal of the project.I’m showing the real-time price surge in different locations on a map. The price surge is shown as a multiplier like is it 1.8 times the normal fare or twice the normal fare. The multiplier is based on the number of pickup requests at that particular location.
So if a ride usually costs 20$ at a place during off-peak hours, it may cost $30 if the multiplier is 1.5 and the multiplier can keep on increasing like 1.8 or twice the normal fare if the number of requests is also increasing.

How is this useful for drivers and passengers?
The profit ratio between the driver and a cab company is 80:20. So a driver gets 80% of the fare. If the driver knows that there is a price surge in a particular location then he could go there to get a pickup request as he would get paid more.
Users can decide whether they are willing to pay the higher fare or wait and request at a later time or request the ride at a place nearby where there is no price surge.
Companies can also use this data to introduce features like low fares during off-peak hours and direct drivers to the place where there is a price surge in order to fulfill more pickup requests.



[Presentation link](https://docs.google.com/presentation/d/1k4JkmKybe1vA3XIKXbkomEsgG9qJASuMiKjh6ghnXZA/edit?usp=sharing)

## Output
![alt text](Images/output.gif)

## Architecture
![alt text](Images/techstack.png)
My dataset is in S3. I’m using Kafka for ingesting the real-time data and sending it to Spark. Processing tasks such as clustering the locations, and calculating price multiplier count are all done in spark. From spark, I’m sending the processed data to Redis and PostgreSQL database. PostgreSQL is used for permanent storage of the data. Redis is used as a temporary in-memory storage for the processed data and is used for accessing the data by the visualization tool dash

## Dataset

I'm using the taxi trip dataset from the City of Chicago [website.](https://data.cityofchicago.org/Transportation/Taxi-Trips/wrvz-psew) It is about 75GB in size and has more than 200 million records. The dataset contains the taxi trip records from 2013 to present. I am using this dataset to sumlate my real time data.

## Engineering challenges
### Clustering Locations
One of the difficulties that I faced is determining which requests are nearby. Since data comes in a high velocity there is very little time to cluster the locations and calculate the multiplier count. I started with calculating the distance between each points using euclidean distance. This took alot of processing time.
![alt text](Images/chal1.png)
I ended up solving this by forming a radius around a location to determine which other ride requests affect the current request. The radius is 0.5km/0.3mi. This reduced the processing time from calculating the distance to just checking if the doppin is within the radius.
![alt text](Images/chal2.png)
### Redis database access
Initially, I was using different database tools. I chose to PostgreSQL. It does a great job of storing data. But I wanted to use a much faster tool for accessing the data. That’s how I decided to use Redis. It is a cache-based database. It works on RAM memory so it is much faster compared to other relational databases.
Redis is a temporary storage solution for quick retrieval of information and PostgreSQL acts as a permanent storage of real time data  so it can be used in the future by other engineers for the analysis of historical data
#### Benchmarks
![alt text](Images/bench1.png)
![alt text](Images/bench2.png)
