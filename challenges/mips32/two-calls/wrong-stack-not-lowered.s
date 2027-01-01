# fails: 3 and 4
.text
sum_of_squares:
    sw    $ra, 0($sp)
    move  $s0, $a1
    jal   square
    lw    $ra, 0($sp)
    jr    $ra

# square(x) returns x times x. Like any routine it may change $t0, $t1 and $a1.
square:
    move  $t0, $a0
    move  $a1, $a0
    mul   $t1, $t0, $a1
    move  $v0, $t1
    jr    $ra
