# Architecture Explanation

The distributed storage platform strictly separates concerns among various network layers.

## High Level Overview

1. **Frontend Application (Next.js)** 
   Handles user sessions, dashboard views, and initiates HTTP file upload requests directly to the API Gateway using `multipart/form-data`.
   
2. **API Gateway (`/gateway`)**
   Serves as the lone publicly accessible interface into the backend network. It:
   - Evaluates JWT credentials.
   - Forwards file metadata to the `Metadata Service` to allocate distributed network nodes.
   - Pushes physical file chunks to the designated `Storage Nodes` concurrently.
   - Validates Quorum condition (Wait for N >= 2 successful writes).

3. **Metadata Service (`/metadata-service`)**
   The logical "brain" of the file system. It does not perform actual disk I/O for heavy files.
   - Stores user mappings, file hashes, and storage node physical locations inside `PostgreSQL`.
   - Actively manages up-to-date node presence using long heartbeat intervals and a Consistent Hash Ring.

4. **Storage Nodes (`/storage-node`)**
   The workhorses. 
   - They wake up, register their URL and capacity to the `Metadata Service`.
   - They blindly accept file bytes matching a `SHA-256` hash and persist it to Docker Volumes (`/app/data`).

## Data Flow (Upload)
1. User uploads a file chunks to Gateway.
2. Gateway calculates a file hash and requests allocation nodes from Metadata.
3. Metadata checks its internal Consistent Hash Ring and picks the 3 most logical nodes for the given string hash.
4. Gateway fires parallel requests to Node A, B, and C.
5. If Node A and B reply `200 OK`, quorum is achieved. Gateway informs Metadata that the file is `ready`.
6. Gateway returns success to Frontend.

## Schema Highlights

- `nodes`: Persistent store of storage node IP addresses and health.
- `files`: Connects users to logical files.
- `file_replicas`: Connects a logical file to physical storage nodes.
