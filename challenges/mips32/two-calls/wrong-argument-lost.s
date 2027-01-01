# fails: 3 and 4
.text
sum_of_squares:
    addiu $sp, $sp, -8
    sw    $ra, 4($sp)
    jal   square
    sw    $v0, 0($sp)
    move  $a0, $a1
    jal   square
    lw    $t0, 0($sp)
    addu  $v0, $v0, $t0
    lw    $ra, 4($sp)
    addiu $sp, $sp, 8
    jr    $ra

# square(x) returns x times x. Like any routine it may change $t0, $t1 and $a1.
square:
    move  $t0, $a0
    move  $a1, $a0
    mul   $t1, $t0, $a1
    move  $v0, $t1
    jr    $ra
