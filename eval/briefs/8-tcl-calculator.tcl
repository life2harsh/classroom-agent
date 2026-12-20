#!/usr/bin/env tclsh
# Simple calculator: reads two numbers and operator, prints result
set a [lindex $argv 0]
set op [lindex $argv 1]
set b [lindex $argv 2]

if {$a eq "" || $op eq "" || $b eq ""} {
    puts "Error: missing arguments"
    exit 1
}

switch -exact -- $op {
    "+" { puts [expr $a + $b] }
    "-" { puts [expr $a - $b] }
    "*" { puts [expr $a * $b] }
    "/" {
        if {$b == 0} {
            puts "Error: division by zero"
        } else {
            puts [expr double($a) / double($b)]
        }
    }
    default { puts "Error: invalid operator" }
}