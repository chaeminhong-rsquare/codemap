package com.demo

import org.springframework.web.bind.annotation.*

@RestController
class PetsController {
    @GetMapping("/api/pets")
    fun list(): List<String> = listOf("rex", "buddy")

    @PostMapping("/api/pets")
    fun create(name: String): String = "added $name"
}
