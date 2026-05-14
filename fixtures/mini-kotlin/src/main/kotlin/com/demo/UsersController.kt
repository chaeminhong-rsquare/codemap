package com.demo

import org.springframework.web.bind.annotation.*

@RestController
class UsersController {
    @GetMapping("/api/users")
    fun list(): List<String> {
        return listOf("alice", "bob")
    }

    @PostMapping("/api/users")
    fun create(name: String): String {
        return "created $name"
    }
}

fun greet(name: String): String = "hello $name"
