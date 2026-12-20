#!/usr/bin/env tclsh
# Read file path from command line argument, check if it exists
set file [lindex $argv 0]
if {$file eq ""} {
    puts "Error: no file path provided"
    exit 1
}
if {[file exists $file]} {
    puts "File exists: $file"
} else {
    puts "File not found: $file"
}