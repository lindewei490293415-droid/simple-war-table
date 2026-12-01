module simple-war-table/bridge

go 1.22.0

toolchain go1.22.3

require (
	github.com/gorilla/websocket v1.5.3
	github.com/lindewei490293415-droid/simple-client v0.0.0
)

replace github.com/lindewei490293415-droid/simple-client => ../upstream/simple-client
