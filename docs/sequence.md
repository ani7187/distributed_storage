# Sequence Diagrams

## File Upload Flow

```mermaid
sequenceDiagram
    participant User as Frontend
    participant GW as API Gateway
    participant MD as Metadata Service
    participant SN1 as Storage Node 1
    participant SN2 as Storage Node 2
    participant SN3 as Storage Node 3
    
    User->>GW: POST /files/upload (File Binary)
    GW->>GW: Calculate SHA-256 Hash
    GW->>MD: POST /files/allocate {hash, size}
    MD->>MD: Find 3 Nodes in Hash Ring
    MD-->>GW: Return [SN1, SN2, SN3] addresses
    
    par Quorum Write
        GW->>SN1: POST /files/:hash (Chunk)
        GW->>SN2: POST /files/:hash (Chunk)
        GW->>SN3: POST /files/:hash (Chunk)
    end
    
    SN1-->>GW: 200 OK
    SN3-->>GW: Error (E.g. timeout)
    SN2-->>GW: 200 OK
    
    GW->>GW: Check Quorum (2/3 Success)
    GW->>MD: POST /files/:id/ready
    GW-->>User: 200 OK {status: 'ok'}
```

## File Download Flow

```mermaid
sequenceDiagram
    participant User as Frontend
    participant GW as API Gateway
    participant MD as Metadata Service
    participant SN as Storage Nodes
    
    User->>GW: GET /files/:id
    GW->>MD: GET /files/:id/locate
    MD->>MD: Verify Ownership + Status === 'ready'
    MD-->>GW: Return Valid Node Addresses
    
    GW->>SN: GET /files/:hash (Attempt on Node 1)
    alt Node 1 Fails
        SN-->>GW: 500 Error
        GW->>SN: GET /files/:hash (Attempt on Node 2)
        SN-->>GW: 200 OK (Binary Stream)
    else Node 1 Succeeds
        SN-->>GW: 200 OK (Binary Stream)
    end
    
    GW-->>User: Content-Disposition (Binary Stream)
```
